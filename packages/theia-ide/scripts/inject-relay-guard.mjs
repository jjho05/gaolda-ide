import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const indexHtmlPath = path.join(projectRoot, 'lib', 'frontend', 'index.html');

const relayGuardScript = `<script>
(function() {
  function initRelayGuard() {
    var AGY_HUB_PORTS = new Set();
    function isAgyHubUrl(url) {
      try {
        var u = new URL(url, window.location.href);
        return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.port && parseInt(u.port, 10) >= 50000 && parseInt(u.port, 10) <= 65535;
      } catch (e) { return false; }
    }
    function getRelayForHub(hubOrigin) {
      var secret = window.sessionStorage?.getItem('__gaolda_theia_embed') || '';
      return fetch('/__gaolda_local_relay', {
        method: 'POST',
        headers: { 
          'content-type': 'application/json',
          'x-gaolda-embed': secret
        },
        body: JSON.stringify({ targetUrl: hubOrigin })
      }).then(function(r) { return r.json(); }).then(function(j) { return j.relayOrigin; }).catch(function() { return null; });
    }
    function rewriteIframe(iframe) {
      var src = iframe.getAttribute('src');
      if (!src || iframe.__gaoldaRelayDone) return;
      if (!isAgyHubUrl(src)) return;
      var hubOrigin;
      try { hubOrigin = new URL(src, window.location.href).origin; } catch (e) { return; }
      getRelayForHub(hubOrigin).then(function(relayOrigin) {
        if (!relayOrigin) return;
        var u = new URL(src, window.location.href);
        iframe.setAttribute('src', relayOrigin + u.pathname + u.search + u.hash);
        iframe.__gaoldaRelayDone = true;
        console.log('[Gaolda] Rewrote AGY iframe to relay:', relayOrigin);
      });
    }
    function sweep() {
      var iframes = document.querySelectorAll('iframe[src]');
      for (var i = 0; i < iframes.length; i++) {
        rewriteIframe(iframes[i]);
      }
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', sweep);
    } else {
      sweep();
    }
    var mo = new MutationObserver(sweep);
    mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  }
  // Ensure the bridge's fetch patching has run
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initRelayGuard);
  } else {
    initRelayGuard();
  }
})();
</script>`;

try {
  let html = fs.readFileSync(indexHtmlPath, 'utf8');
  if (html.includes('AGY_HUB_PORTS')) {
    console.log('Relay guard already injected');
    process.exit(0);
  }
  const headEnd = html.indexOf('</head>');
  if (headEnd === -1) {
    console.error('Could not find </head> in index.html');
    process.exit(1);
  }
  html = html.slice(0, headEnd) + relayGuardScript + html.slice(headEnd);
  fs.writeFileSync(indexHtmlPath, html, 'utf8');
  console.log('Relay guard script injected into index.html');
} catch (err) {
  console.error('Failed to inject relay guard:', err);
  process.exit(1);
}
