package com.swmansion.enriched.markdown

import android.graphics.Color
import com.facebook.react.bridge.JavaOnlyMap
import com.swmansion.enriched.markdown.parser.MarkdownASTNode
import com.swmansion.enriched.markdown.parser.MarkdownASTNode.NodeType
import com.swmansion.enriched.markdown.spans.LinkFaviconSpan
import com.swmansion.enriched.markdown.spans.LinkPillIconCache
import com.swmansion.enriched.markdown.spans.LinkSpan
import com.swmansion.enriched.markdown.test.MarkdownRenderTestSupport
import com.swmansion.enriched.markdown.test.TestAstFactory
import com.swmansion.enriched.markdown.utils.text.conversion.HTMLGenerator
import com.swmansion.enriched.markdown.utils.text.conversion.MarkdownExtractor
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(manifest = Config.NONE, sdk = [34])
class LinkFaviconRenderingTest {
  private val template = "https://www.google.com/s2/favicons?domain={host}&sz=64"
  private lateinit var originalRemoteLoader: (android.content.Context, String, Map<String, String>, (android.graphics.Bitmap?) -> Unit) -> Unit

  @Before
  fun setUp() {
    originalRemoteLoader = LinkPillIconCache.remoteLoader
    LinkPillIconCache.remoteLoader = { _, _, _, callback -> callback(null) }
  }

  @After
  fun tearDown() {
    LinkPillIconCache.remoteLoader = originalRemoteLoader
  }

  @Test
  fun resolvesPublicHostsAndFallsBackForLocalHosts() {
    assertEquals(
      "https://www.google.com/s2/favicons?domain=github.com&sz=64",
      LinkFaviconSpan.resolveFaviconUrl("https://github.com/getpaseo/paseo", template)?.faviconUrl,
    )
    assertEquals(
      "https://www.google.com/s2/favicons?domain=www.paseo.sh&sz=64",
      LinkFaviconSpan.resolveFaviconUrl("www.paseo.sh/docs", template)?.faviconUrl,
    )

    val local = LinkFaviconSpan.resolveFaviconUrl("http://localhost:3000/app", template)
    assertNotNull(local)
    assertNull(local?.faviconUrl)

    val ip = LinkFaviconSpan.resolveFaviconUrl("http://127.0.0.1:8080/api", template)
    assertNotNull(ip)
    assertNull(ip?.faviconUrl)

    assertNull(LinkFaviconSpan.resolveFaviconUrl("src/index.ts", template))
    assertNull(LinkFaviconSpan.resolveFaviconUrl("mailto:hello@paseo.sh", template))
  }

  @Test
  fun prependsFaviconToWebsiteLinksAndStripsFromCopyAndExport() {
    val style =
      MarkdownRenderTestSupport.styleConfig(
        link =
          mapOf(
            "favicon" to
              JavaOnlyMap.of(
                "enabled",
                true,
                "urlTemplate",
                template,
                "fallbackColor",
                Color.GRAY.toDouble(),
              ),
          ),
      )

    val websiteLink =
      MarkdownASTNode(
        NodeType.Link,
        attributes = mapOf("url" to "https://github.com/getpaseo/paseo"),
        children = listOf(TestAstFactory.text("GitHub")),
      )
    val fileLink =
      MarkdownASTNode(
        NodeType.Link,
        attributes = mapOf("url" to "src/index.ts"),
        children = listOf(TestAstFactory.text("src/index.ts")),
      )

    val spanned =
      MarkdownRenderTestSupport.render(
        style,
        TestAstFactory.paragraph(websiteLink, TestAstFactory.text(" "), fileLink),
      )

    val favicons = spanned.getSpans(0, spanned.length, LinkFaviconSpan::class.java)
    assertEquals(1, favicons.size)
    assertEquals(0, spanned.getSpanStart(favicons[0]))
    assertEquals(1, spanned.getSpanEnd(favicons[0]))

    val links = spanned.getSpans(0, spanned.length, LinkSpan::class.java)
    assertEquals(2, links.size)
    assertEquals(0, spanned.getSpanStart(links[0]))

    assertEquals("GitHub src/index.ts", LinkFaviconSpan.stripPlaceholders(spanned))
    val extracted = MarkdownExtractor.extractFromSpannable(spanned, 0, spanned.length)
    assertFalse(extracted.contains('\uFFFC'))
    assertTrue(extracted.contains("[GitHub](https://github.com/getpaseo/paseo)"))

    val html = HTMLGenerator.generateHTML(spanned, style, 1f, 1f, false)
    assertFalse(html.contains('\uFFFC'))
    assertTrue(html.contains("GitHub"))
  }
}
