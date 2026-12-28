package com.movix.app.proxy

import java.net.InetAddress
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaProxyPolicyTest {
    @Test
    fun rewritesRelativeAbsoluteAndQuotedPlaylistUris() {
        val input = """
            #EXTM3U
            video/720.m3u8
            https://media.example/absolute.ts
            #EXT-X-KEY:METHOD=AES-128,URI="key.bin"
            #EXT-X-MEDIA:TYPE=SUBTITLES,URI='subs/fr.m3u8'
            #EXT-X-MAP:URI="data:application/octet-stream;base64,AA=="
        """.trimIndent()

        val output = MediaProxyPolicy.rewritePlaylist(
            input,
            "https://cdn.example/root/master.m3u8",
        ) { "LOCAL:$it" }

        assertTrue(output.contains("LOCAL:https://cdn.example/root/video/720.m3u8"))
        assertTrue(output.contains("LOCAL:https://media.example/absolute.ts"))
        assertTrue(output.contains("URI=\"LOCAL:https://cdn.example/root/key.bin\""))
        assertTrue(output.contains("URI='LOCAL:https://cdn.example/root/subs/fr.m3u8'"))
        assertTrue(output.contains("URI=\"data:application/octet-stream;base64,AA==\""))
    }

    @Test
    fun servesMaskedFctvSegmentsFromTheirRealAddress() {
        // Segment réel du 2026-12-24 (adresse expirée).
        val masked = "1798137134954.json?_ver=1798137141" +
            "&_ctump=aXAc0z2NI1p6L2MNp3I6LJ5hMF40n2c3owqipzyanJ5uoUE5MQEyA2AioaAcp3DhrUy6" +
            "&_ctuph=DnIQzHcKY2AzLJkfY3ZlZQNkY3LmLv9mZUV1pwEhAT5IEGOjHJWcJGACMxkYrTunE080pQASM1c2" +
            "AGOiZ04yZ0DinTIxrF9mrS8kZQD3ZwN2YmR3BGtkZmpkZmD5AGDhnaOaC192MKV9ZGp5BQRmAmR0ZFMspmR9" +
            "MTMzAmVlMJZ%3D&_ctutt=fWjpDFEwZv41&_s1=876b6f19"
        val plain = "segment.json?_ver=1"
        val broken = "segment.json?_ctump=12345678!!!&_ctuph=12345678abc"

        val output = MediaProxyPolicy.rewritePlaylist(
            listOf("#EXTM3U", masked, plain, broken).joinToString("\n"),
            "https://cdn.example/token-one/index.m3u8",
        ) { "LOCAL:$it" }

        assertEquals(
            listOf(
                "#EXTM3U",
                "LOCAL:https://suzanne.4kjwn7originaltyd4e7consist.xyz/cfall/s2001/v3b/" +
                    "s0r5r4n4nUE0pQbiY3OfLKxhZGO4p3EgZv50o3N%3D/hedy/sx_1047206/" +
                    "1798137134954.jpg?_ver=1798137141&_s1=dff722ec",
                "LOCAL:https://cdn.example/token-one/$plain",
                "LOCAL:https://cdn.example/token-one/$broken",
            ),
            output.lines(),
        )
    }

    @Test
    fun copiesTheVidzyTokenToEveryChildUrl() {
        // Lecteur Vidzy du 2026-12-28 : sans `s`/`e`, le CDN répond 403.
        val base = "https://u14.vidzy.org/hls/e77dd1f8d451"
        val token = "s=LdjikcKNICzSIxWaUoK79w&e=1798505523"
        fun rewrite(playlistUrl: String, vararg lines: String) =
            MediaProxyPolicy.rewritePlaylist(lines.joinToString("\n"), playlistUrl) { it }.lines()

        assertEquals(
            listOf(
                "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aud\",URI=\"$base/a0/index.m3u8?$token\"",
                "$base/v_sd/index.m3u8?$token",
            ),
            rewrite(
                "$base/master.m3u8?$token",
                "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aud\",URI=\"a0/index.m3u8\"",
                "v_sd/index.m3u8",
            ),
        )
        assertEquals(
            listOf("$base/v_sd/seg0000.ts?$token", "https://cdn.example/hls/a/seg.ts"),
            rewrite("$base/v_sd/index.m3u8?$token", "seg0000.ts", "https://cdn.example/hls/a/seg.ts"),
        )
    }

    @Test
    fun wrapsDirectSubtitleFilesInAnInlinePlaylist() {
        val input = """
            #EXTM3U
            #EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",URI="subs/fr.vtt"
            video/1080.m3u8
        """.trimIndent()

        val output = MediaProxyPolicy.rewritePlaylist(
            input,
            "https://cdn.example/root/master.m3u8",
        ) { "LOCAL:$it" }

        val dataUriMatch = Regex(
            """URI="(data:application/vnd\.apple\.mpegurl,[^"]+)"""",
        ).find(output)
        assertTrue("Le sous-titre direct doit devenir une playlist data:", dataUriMatch != null)

        val wrapper = URLDecoder.decode(
            dataUriMatch!!.groupValues[1].substringAfter(','),
            StandardCharsets.UTF_8.name(),
        )
        assertTrue(wrapper.startsWith("#EXTM3U\n"))
        assertTrue(wrapper.contains("LOCAL:https://cdn.example/root/subs/fr.vtt"))
        assertTrue(output.contains("LOCAL:https://cdn.example/root/video/1080.m3u8"))
        assertFalse(output.contains("URI=\"LOCAL:https://cdn.example/root/subs/fr.vtt\""))
    }

    @Test
    fun validatesOnlyPublicHttpsDestinations() {
        val publicResolver = { _: String ->
            listOf(InetAddress.getByAddress(byteArrayOf(93, 184.toByte(), 216.toByte(), 34)))
        }

        val accepted = MediaProxyPolicy.validatePublicHttpsUrl(
            "https://cdn.example/video/master.m3u8",
            publicResolver,
        )
        assertEquals("https", accepted.scheme)
        assertEquals("cdn.example", accepted.host)

        for (url in listOf(
            "http://cdn.example/video.ts",
            "https://127.0.0.1/video.ts",
            "https://10.0.0.8/video.ts",
            "https://user:pass@cdn.example/video.ts",
            "https://cdn.example:8443/video.ts",
        )) {
            assertThrows(IllegalArgumentException::class.java) {
                MediaProxyPolicy.validatePublicHttpsUrl(url, publicResolver)
            }
        }
    }

    @Test
    fun rejectsReservedLocalHostNames() {
        // Parite iOS : le chemin Cast LAN valide seulement la syntaxe (pas de
        // DNS), donc les noms reserves au reseau local doivent etre refuses ici.
        for (url in listOf(
            "https://localhost/video.ts",
            "https://box.localhost/video.ts",
            "https://nas.local/video.ts",
            "https://printer.home.arpa/video.ts",
            "https://metadata.internal/video.ts",
            "https://router.localdomain/video.ts",
            "https://NAS.LOCAL./video.ts",
        )) {
            assertThrows(IllegalArgumentException::class.java) {
                MediaProxyPolicy.validateHttpsUrlSyntax(url)
            }
        }

        // Les CDN reels dont le nom contient ces mots restent joignables.
        for (url in listOf(
            "https://r1.fsvid.lol/video/master.m3u8",
            "https://u14.vidzy.cc/video/master.m3u8",
            "https://local.example.com/video.ts",
            "https://internal-cdn.example/video.ts",
        )) {
            assertEquals("https", MediaProxyPolicy.validateHttpsUrlSyntax(url).scheme)
        }
    }

    @Test
    fun rejectsPrivateDnsAnswers() {
        val privateResolver = { _: String ->
            listOf(InetAddress.getByAddress(byteArrayOf(192.toByte(), 168.toByte(), 1, 25)))
        }

        assertThrows(IllegalArgumentException::class.java) {
            MediaProxyPolicy.validatePublicHttpsUrl(
                "https://cdn.example/video.ts",
                privateResolver,
            )
        }
    }

    @Test
    fun rejectsDocumentationAndReservedUpstreamAddresses() {
        for (address in listOf(
            "192.0.2.1",
            "198.51.100.9",
            "203.0.113.7",
            "192.0.0.8",
            "2001:db8::1",
        )) {
            assertTrue(
                "$address must not be treated as a public upstream",
                MediaProxyPolicy.isForbiddenAddress(InetAddress.getByName(address)),
            )
        }
        assertFalse(
            MediaProxyPolicy.isForbiddenAddress(InetAddress.getByName("93.184.216.34")),
        )
        assertFalse(
            MediaProxyPolicy.isForbiddenAddress(
                InetAddress.getByName("2606:2800:220:1:248:1893:25c8:1946"),
            ),
        )
    }

    @Test
    fun detectsTheFsvidVidzyDecoyStream() {
        // Le CDN repond 302 vers ce flux quand il refuse la requete : le suivre
        // ferait lire la video troll au lieu de remonter un echec.
        assertTrue(MediaProxyPolicy.isProviderDecoyUrl("https://s1.fsvid.lol/troll/master.m3u8"))
        assertTrue(MediaProxyPolicy.isProviderDecoyUrl("https://s1.fsvid.lol/troll/seg0.ts"))
        assertTrue(MediaProxyPolicy.isProviderDecoyUrl("https://u14.vidzy.cc/troll/master.m3u8"))
        // Leurre servi en 200 a l'URL reelle du master (releve le 2026-10-15).
        assertTrue(MediaProxyPolicy.isProviderDecoyUrl("https://s1.fsvid.lol/e/seg0.ts"))
        assertTrue(MediaProxyPolicy.isProviderDecoyUrl("https://u14.vidzy.cc/e/seg8.ts"))
        assertFalse(
            MediaProxyPolicy.isProviderDecoyUrl(
                "https://s1.fsvid.lol/hls2/01/00031/id_n/seg-1-v1-a1.ts?t=x",
            ),
        )
        assertFalse(MediaProxyPolicy.isProviderDecoyUrl("https://cdn.example.com/e/seg0.ts"))

        // Un vrai flux, et un hote tiers qui contient "troll", restent acceptes.
        assertFalse(
            MediaProxyPolicy.isProviderDecoyUrl(
                "https://r1.fsvid.lol/hls2/03/00005/5b1wl2a101nm_n/master.m3u8?t=x",
            ),
        )
        assertFalse(MediaProxyPolicy.isProviderDecoyUrl("https://cdn.example.com/troll/master.m3u8"))
        assertFalse(MediaProxyPolicy.isProviderDecoyUrl("https://r1.fsvid.lol/controller/master.m3u8"))
    }

    @Test
    fun sanitizesRequestHeadersWithAnAllowlist() {
        val sanitized = MediaProxyPolicy.sanitizeRequestHeaders(
            mapOf(
                "Origin" to "https://vidzy.org",
                "referer" to "https://vidzy.org/",
                "Range" to "bytes=0-1023",
                "Accept" to "*/*",
                "User-Agent" to "Movix",
                "sec-ch-ua" to "\"Chromium\";v=\"140\"",
                "sec-fetch-site" to "cross-site",
                "Sec-Fetch-Mode" to "cors",
                "SEC-FETCH-DEST" to "empty",
                "Host" to "attacker.invalid",
                "Connection" to "keep-alive",
                "Cookie" to "secret=value",
                "Authorization" to "Bearer secret",
                "X-Injected" to "bad\r\nHeader: value",
            ),
        )

        assertEquals("https://vidzy.org", sanitized["Origin"])
        assertEquals("https://vidzy.org/", sanitized["Referer"])
        assertEquals("bytes=0-1023", sanitized["Range"])
        // Sans Sec-Ch-Ua, Fsvid redirige vers son flux leurre et Vidzy repond 403.
        assertEquals("\"Chromium\";v=\"140\"", sanitized["Sec-Ch-Ua"])
        assertEquals("cross-site", sanitized["Sec-Fetch-Site"])
        assertEquals("cors", sanitized["Sec-Fetch-Mode"])
        assertEquals("empty", sanitized["Sec-Fetch-Dest"])
        assertFalse(sanitized.containsKey("Host"))
        assertFalse(sanitized.containsKey("Connection"))
        assertFalse(sanitized.containsKey("Cookie"))
        assertFalse(sanitized.containsKey("Authorization"))
        assertFalse(sanitized.containsKey("X-Injected"))
    }

    @Test
    fun usesSigningCompatibleUserAgentForEveryPlaybackHost() {
        // Chaine complete : la version majeure doit correspondre a celle
        // qu'annonce PLAYBACK_SEC_CH_UA, sans quoi Fsvid sert son flux leurre.
        val signedUserAgent =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"

        for (url in listOf(
            "https://r1.fsvid.lol/video/master.m3u8",
            "https://u14.vidzy.cc/video/master.m3u8",
            "https://vidzy.org/embed-example",
            "https://fsvid.lol.attacker.example/video/master.m3u8",
            "https://media.example/video/master.m3u8",
            "not-a-url",
        )) {
            assertEquals(signedUserAgent, MediaProxyPolicy.playbackUserAgent(url))
        }
    }

    @Test
    fun limitsExplicitEncodingToTheProviderDomains() {
        // Fsvid/Vidzy servent un faux master a tout Accept-Encoding qui n'est
        // pas exactement celui de Chrome.
        for (host in listOf("r1.fsvid.lol", "fsvid.lol", "u14.vidzy.cc", "vidzy.org")) {
            assertEquals(
                "gzip, deflate, br, zstd",
                MediaProxyPolicy.playbackAcceptEncoding("https://$host/master.m3u8"),
            )
        }
        for (host in listOf("strm4.uqload.vc", "strm1.uqload.bz", "STRM4.UQLOAD.VC.")) {
            assertEquals(
                "identity, gzip;q=0, deflate;q=0, br;q=0, zstd;q=0",
                MediaProxyPolicy.playbackAcceptEncoding("https://$host/master.m3u8"),
            )
        }
        for (url in listOf(
            "https://vidzy.cc.attacker.example/master.m3u8",
            "https://notuqload.vc/master.m3u8",
            "https://media.example/master.m3u8?source=uqload.vc",
            "not-a-url",
        )) {
            assertEquals(null, MediaProxyPolicy.playbackAcceptEncoding(url))
        }
    }

    @Test
    fun routesFsvidVidzyToTheBrowserImpersonation() {
        // Leur CDN exige le TLS d'un navigateur ET l'Accept-Encoding exact de
        // Chrome : ni Cronet ni OkHttp, seul libcurl-impersonate.
        for (host in listOf("r1.fsvid.lol", "fsvid.lol", "u14.vidzy.cc", "vidzy.org", "V6.VIDZY.CC.")) {
            assertTrue(MediaProxyPolicy.requiresBrowserImpersonation("https://$host/master.m3u8"))
            assertFalse(MediaProxyPolicy.requiresOkHttpUpstream("https://$host/master.m3u8"))
        }
        assertFalse(MediaProxyPolicy.requiresBrowserImpersonation("https://vidzy.cc.attacker.example/m.m3u8"))
        assertFalse(MediaProxyPolicy.requiresBrowserImpersonation("https://notfsvid.lol/m.m3u8"))
        assertFalse(MediaProxyPolicy.requiresBrowserImpersonation("https://strm4.uqload.vc/m.m3u8"))
        assertFalse(MediaProxyPolicy.requiresBrowserImpersonation("not-a-url"))
    }

    @Test
    fun keepsOnlyUqloadOnOkHttp() {
        for (host in listOf("strm4.uqload.vc", "STRM4.UQLOAD.VC.")) {
            assertTrue(MediaProxyPolicy.requiresOkHttpUpstream("https://$host/master.m3u8"))
        }
        assertFalse(MediaProxyPolicy.requiresOkHttpUpstream("https://notuqload.vc/master.m3u8"))
        assertFalse(MediaProxyPolicy.requiresOkHttpUpstream("not-a-url"))
    }

    @Test
    fun buildsOpaqueLoopbackUrls() {
        val localUrl = MediaProxyPolicy.buildLoopbackUrl(
            port = 28123,
            processSecret = "process-secret",
            sessionId = "session-id",
            resourceId = "resource-id",
        )

        assertEquals(
            "http://127.0.0.1:28123/p/process-secret/session-id/resource-id",
            localUrl,
        )
        assertFalse(localUrl.contains("vidzy"))
        assertFalse(localUrl.contains("m3u8"))
    }

    @Test
    fun loopbackUrlContractCannotBeUsedAsCast() {
        val loopback = MediaProxyPolicy.buildLoopbackUrl(
            port = 28123,
            processSecret = "process-secret",
            sessionId = "session-id",
            resourceId = "resource-id",
        )

        assertTrue(loopback.startsWith("http://127.0.0.1:28123/p/"))
        assertFalse(loopback.contains("/cast/"))
    }
}
