package com.swmansion.enriched.markdown.spans

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.net.Uri
import android.text.Spanned
import android.text.style.ReplacementSpan
import android.view.View
import com.swmansion.enriched.markdown.spoiler.isConcealedBySpoiler
import java.lang.ref.WeakReference
import java.net.URLEncoder
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * Leading inline favicon span for website links. Occupies a fixed square slot plus trailing
 * gap so async favicon downloads only invalidate the view and never trigger relayout. Draws
 * a themed vector globe while loading, on failure, or for non-public/local hosts.
 */
class LinkFaviconSpan(
  faviconUri: String?,
  private val fallbackColor: Int,
  context: Context,
  requestHeaders: Map<String, String> = emptyMap(),
) : ReplacementSpan() {
  @Volatile
  private var icon: Bitmap? = null

  private val views = ArrayList<WeakReference<View>>()

  init {
    if (!faviconUri.isNullOrEmpty()) {
      if (LinkPillIconCache.isRemote(faviconUri)) {
        if (!LinkPillIconCache.hasFailedRecently(faviconUri, requestHeaders)) {
          LinkPillIconCache
            .loadRemote(context, faviconUri, requestHeaders) { loaded ->
              if (loaded != null) {
                icon = loaded
                invalidateViews()
              }
            }?.let { icon = it }
        }
      } else {
        icon = LinkPillIconCache.load(context, faviconUri)
      }
    }
  }

  fun registerView(view: View) {
    views.removeAll { it.get() == null || it.get() === view }
    views.add(WeakReference(view))
  }

  private fun invalidateViews() {
    views.removeAll { it.get() == null }
    views.forEach { it.get()?.invalidate() }
  }

  override fun getSize(
    paint: Paint,
    text: CharSequence,
    start: Int,
    end: Int,
    fm: Paint.FontMetricsInt?,
  ): Int {
    val side = max(MIN_SIDE_PX, paint.textSize * SIZE_RATIO)
    val leadingGap = paint.textSize * LEADING_GAP_RATIO
    val trailingGap = paint.textSize * TRAILING_GAP_RATIO
    return ceil(leadingGap + side + trailingGap).toInt()
  }

  override fun draw(
    canvas: Canvas,
    text: CharSequence,
    start: Int,
    end: Int,
    x: Float,
    top: Int,
    y: Int,
    bottom: Int,
    paint: Paint,
  ) {
    if (text is Spanned && text.isConcealedBySpoiler(start, end)) return
    val side = max(MIN_SIDE_PX, paint.textSize * SIZE_RATIO)
    val leadingGap = paint.textSize * LEADING_GAP_RATIO
    val metrics = drawMetrics.also { paint.getFontMetrics(it) }
    // Center vertically against cap-height with slight upward optical nudge.
    val capCenterY = y + metrics.ascent * 0.39f - paint.textSize * VERTICAL_NUDGE_RATIO
    val iconLeft = x + leadingGap
    val iconTop = capCenterY - side / 2f
    slotRect.set(iconLeft, iconTop, iconLeft + side, iconTop + side)

    val bitmap = icon
    if (bitmap != null && bitmap.width > 0 && bitmap.height > 0) {
      val radius = min(side * 0.2f, side / 2f)
      clipPath.reset()
      clipPath.addRoundRect(slotRect, radius, radius, Path.Direction.CW)
      val save = canvas.save()
      canvas.clipPath(clipPath)
      val scale = side / max(bitmap.width, bitmap.height)
      val drawW = bitmap.width * scale
      val drawH = bitmap.height * scale
      val drawLeft = slotRect.left + (side - drawW) / 2f
      val drawTop = slotRect.top + (side - drawH) / 2f
      drawRect.set(drawLeft, drawTop, drawLeft + drawW, drawTop + drawH)
      canvas.drawBitmap(bitmap, null, drawRect, iconPaint)
      canvas.restoreToCount(save)
    } else {
      drawFallbackGlobe(canvas, slotRect, fallbackColor)
    }
  }

  data class FaviconResolution(
    val faviconUrl: String?,
  )

  companion object {
    private const val SIZE_RATIO = 0.82f
    private const val LEADING_GAP_RATIO = 0.10f
    private const val TRAILING_GAP_RATIO = 0.20f
    private const val VERTICAL_NUDGE_RATIO = 0.07f
    private const val MIN_SIDE_PX = 9f

    private val IPV4_REGEX = Regex("^\\d{1,3}(?:\\.\\d{1,3}){3}$")
    private val NON_PUBLIC_SUFFIXES =
      listOf(
        ".localhost",
        ".local",
        ".internal",
        ".lan",
        ".home",
        ".home.arpa",
        ".corp",
        ".invalid",
        ".test",
      )

    // Drawing runs on the main thread, so all favicon spans share scratch objects.
    private val iconPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val globePaint =
      Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
      }
    private val drawMetrics = Paint.FontMetrics()
    private val slotRect = RectF()
    private val drawRect = RectF()
    private val globeRect = RectF()
    private val meridianRect = RectF()
    private val clipPath = Path()

    fun isPublicWebsiteHostname(hostname: String): Boolean {
      val normalized = hostname.trim().lowercase().trimEnd('.')
      if (normalized.isEmpty() || !normalized.contains('.')) return false
      if (normalized.contains(':') || normalized.startsWith('[') || IPV4_REGEX.matches(normalized)) {
        return false
      }
      return NON_PUBLIC_SUFFIXES.none { normalized.endsWith(it) }
    }

    /**
     * Resolves a Markdown link URL to its favicon URL. Returns null for non-website links.
     * Returns `FaviconResolution(faviconUrl = null)` for local/non-public hosts so callers
     * render the fallback globe without leaking internal hostnames to a third-party service.
     */
    fun resolveFaviconUrl(
      linkUrl: String,
      urlTemplate: String,
    ): FaviconResolution? {
      val trimmed = linkUrl.trim()
      if (trimmed.isEmpty()) return null
      val lower = trimmed.lowercase()
      val candidate =
        when {
          lower.startsWith("https://") || lower.startsWith("http://") -> trimmed
          lower.startsWith("www.") -> "https://$trimmed"
          else -> return null
        }

      val parsed = runCatching { Uri.parse(candidate) }.getOrNull() ?: return null
      val scheme = parsed.scheme?.lowercase()
      if (scheme != "http" && scheme != "https") return null
      val host = parsed.host?.lowercase()?.trimEnd('.').orEmpty()
      if (host.isEmpty()) return null

      if (urlTemplate.isEmpty() || !isPublicWebsiteHostname(host)) {
        return FaviconResolution(null)
      }
      val encodedHost = runCatching { URLEncoder.encode(host, "UTF-8") }.getOrDefault(host)
      return FaviconResolution(urlTemplate.replace("{host}", encodedHost))
    }

    private fun drawFallbackGlobe(
      canvas: Canvas,
      rect: RectF,
      color: Int,
    ) {
      val side = min(rect.width(), rect.height())
      val strokeWidth = max(1.5f, side * 0.085f)
      globePaint.color = color
      globePaint.strokeWidth = strokeWidth
      globeRect.set(rect)
      globeRect.inset(strokeWidth, strokeWidth)
      val cx = globeRect.centerX()
      val cy = globeRect.centerY()
      val r = globeRect.width() / 2f

      canvas.drawOval(globeRect, globePaint)
      canvas.drawLine(globeRect.left, cy, globeRect.right, cy, globePaint)
      meridianRect.set(cx - r * 0.44f, globeRect.top, cx + r * 0.44f, globeRect.bottom)
      canvas.drawOval(meridianRect, globePaint)
    }

    fun registerView(
      text: CharSequence?,
      view: View,
    ) {
      val spanned = text as? Spanned ?: return
      spanned.getSpans(0, spanned.length, LinkFaviconSpan::class.java).forEach { it.registerView(view) }
    }

    /** Strips U+FFFC placeholder characters belonging to [LinkFaviconSpan] from copied/spoken text. */
    fun stripPlaceholders(text: CharSequence): String {
      if (text !is Spanned) return text.toString()
      val spans = text.getSpans(0, text.length, LinkFaviconSpan::class.java)
      if (spans.isEmpty()) return text.toString()
      val out = StringBuilder(text.length)
      for (i in text.indices) {
        if (text[i] == '\uFFFC' && text.getSpans(i, i + 1, LinkFaviconSpan::class.java).isNotEmpty()) {
          continue
        }
        out.append(text[i])
      }
      return out.toString()
    }
  }
}
