import './assets/vendor/megapolis-support/v1.4.0.js?rev=abort-compat'
import { supportColors } from './support-colors.js'

const footerLayout = new CSSStyleSheet()
footerLayout.replaceSync(`
  :host {
    --green: var(--support-widget-accent);
  }

  .launcher, .primary, .chat-head { color: var(--support-widget-text); }
  .text-action { color: var(--support-widget-ink); }
  :focus-visible { outline-color: var(--support-widget-ink); }

  @supports (color: color-mix(in srgb, black, white)) {
    .message.visitor, .recovery {
      background: color-mix(in srgb, var(--green) 16%, white);
      border-color: color-mix(in srgb, var(--green) 40%, white);
    }
  }

  .widget {
    --panel-side: max(24px, env(safe-area-inset-right));
    --panel-inset-bottom: max(24px, env(safe-area-inset-bottom));
    --panel-width: min(404px, calc(100% - 48px));
    display: block;
    position: static;
    width: auto;
  }

  .chat-panel {
    position: fixed;
    z-index: 1000;
    inset-inline-end: var(--panel-side);
    bottom: calc(var(--panel-inset-bottom) + 64px);
    width: var(--panel-width);
  }

  @media (max-width: 600px) {
    .widget {
      --panel-side: max(10px, env(safe-area-inset-right));
      --panel-inset-bottom: max(12px, env(safe-area-inset-bottom));
      --panel-width: calc(100% - var(--panel-side) - max(10px, env(safe-area-inset-left)));
    }
  }

  @media (max-height: 420px) {
    .chat-panel--thread { bottom: var(--panel-inset-bottom); }
    .widget:has(.chat-panel--thread) .launcher { display: inline-flex; }
  }
`)

export function mountFooterSupport(widget) {
  const { accent, text, ink } = supportColors(widget)
  widget.style.setProperty('--support-widget-accent', accent)
  widget.style.setProperty('--support-widget-text', text)
  widget.style.setProperty('--support-widget-ink', ink)
  widget.shadowRoot.adoptedStyleSheets = [...widget.shadowRoot.adoptedStyleSheets, footerLayout]
  widget.hidden = false
}
