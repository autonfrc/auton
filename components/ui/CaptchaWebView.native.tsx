import React, { useMemo, useState } from 'react'
import { View } from 'react-native'
import { WebView } from 'react-native-webview'
import * as Crypto from 'expo-crypto'
import {
  buildCaptchaHtml, CAPTCHA_ORIGIN, isAllowedCaptchaNavigation, makeNonce, parseCaptchaMessage,
  type CaptchaMessage,
} from '../../lib/captchaBridge'

// Turnstile in a locked-down WebView, for the native app (native item 2). The
// lockdown is described in lib/captchaBridge.ts. Captcha.tsx owns the state
// (tokens, timers, the Retry notice); this only runs one widget and reports what
// it says. Captcha.tsx remounts it (a new `key`) to reset or retry, which also
// gives each run a fresh nonce.
export function CaptchaWebView({ siteKey, onMessage }: {
  siteKey: string
  onMessage: (m: CaptchaMessage) => void
}) {
  const nonce = useMemo(() => makeNonce(Crypto.getRandomBytes), [])
  const html = useMemo(() => buildCaptchaHtml(siteKey, nonce), [siteKey, nonce])
  // Invisible keys draw nothing; an interactive challenge grows the page and
  // the page reports its height. 1 px keeps the WebView laid out and running.
  const [height, setHeight] = useState(1)

  return (
    <View style={{ height: Math.max(1, height), alignSelf: 'stretch' }} testID="captcha-webview">
      <WebView
        source={{ html, baseUrl: CAPTCHA_ORIGIN }}
        // '*' so every URL reaches the check below; a narrower list would make the
        // library open refused URLs in another app (see lib/captchaBridge.ts).
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={(req) => isAllowedCaptchaNavigation(req.url, req.isTopFrame !== false)}
        onMessage={(e) => {
          const m = parseCaptchaMessage(e.nativeEvent.data, nonce)
          if (!m) return
          if (m.type === 'size') { setHeight(m.height); return }
          onMessage(m)
        }}
        onError={() => onMessage({ type: 'loadfail' })}
        onHttpError={() => onMessage({ type: 'loadfail' })}
        // Android can kill the WebView's renderer (memory, or the screen being torn
        // down; seen in Test Lab 2026-11-26). The library keeps the app alive; this
        // shows the Retry notice instead of a captcha that never answers.
        onRenderProcessGone={() => onMessage({ type: 'loadfail' })}
        onContentProcessDidTerminate={() => onMessage({ type: 'loadfail' })}
        // Turnstile needs these (Cloudflare's mobile guide): JS, DOM storage and
        // cookies, including its own third-party iframe's. The user agent is left
        // as the system's: changing it mid-session makes the challenge fail.
        javaScriptEnabled
        domStorageEnabled
        thirdPartyCookiesEnabled
        // Everything else off.
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        allowsLinkPreview={false}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        mixedContentMode="never"
        geolocationEnabled={false}
        mediaPlaybackRequiresUserAction
        allowsInlineMediaPlayback={false}
        webviewDebuggingEnabled={false}
        saveFormDataDisabled
        cacheEnabled
        scrollEnabled={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        style={{ backgroundColor: 'transparent' }}
        containerStyle={{ backgroundColor: 'transparent' }}
      />
    </View>
  )
}
