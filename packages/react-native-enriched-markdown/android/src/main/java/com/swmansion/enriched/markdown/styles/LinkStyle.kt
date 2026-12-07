package com.swmansion.enriched.markdown.styles

import android.graphics.Color
import com.facebook.react.bridge.ReadableMap

data class LinkFaviconStyle(
  val enabled: Boolean = false,
  val urlTemplate: String = "",
  val fallbackColor: Int = Color.GRAY,
) {
  companion object {
    fun fromReadableMap(
      map: ReadableMap?,
      parser: StyleParser,
    ): LinkFaviconStyle {
      if (map == null) return LinkFaviconStyle()
      val enabled = parser.parseBoolean(map, "enabled", false)
      val urlTemplate = if (map.hasKey("urlTemplate") && !map.isNull("urlTemplate")) parser.parseString(map, "urlTemplate") else ""
      val fallbackColor = parser.parseOptionalColor(map, "fallbackColor") ?: Color.GRAY
      return LinkFaviconStyle(enabled, urlTemplate, fallbackColor)
    }
  }
}

data class LinkStyle(
  val fontFamily: String,
  val color: Int,
  val underline: Boolean,
  val backgroundColor: Int,
  val favicon: LinkFaviconStyle = LinkFaviconStyle(),
) {
  companion object {
    fun fromReadableMap(
      map: ReadableMap,
      parser: StyleParser,
    ): LinkStyle {
      val fontFamily = parser.parseString(map, "fontFamily")
      val color = parser.parseColor(map, "color")
      val underline = map.getBoolean("underline")
      val backgroundColor = parser.parseColor(map, "backgroundColor")
      val faviconMap = if (map.hasKey("favicon") && !map.isNull("favicon")) map.getMap("favicon") else null
      val favicon = LinkFaviconStyle.fromReadableMap(faviconMap, parser)
      return LinkStyle(fontFamily, color, underline, backgroundColor, favicon)
    }
  }
}
