import type { CaptchaMessage } from '../../lib/captchaBridge'

// Web build: the captcha runs in the page itself (Captcha.tsx), so there is no
// WebView. The native version is CaptchaWebView.native.tsx; this keeps
// react-native-webview out of the web bundle.
export function CaptchaWebView(_props: { siteKey: string; onMessage: (m: CaptchaMessage) => void }): null {
  return null
}
