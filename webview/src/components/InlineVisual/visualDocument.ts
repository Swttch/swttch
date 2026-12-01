/**
 * The page a visual is drawn in. Claude's code runs in a sandboxed frame with an origin of its own: it cannot
 * reach the chat, and it talks to it only through the messages below. That frame sits inside one more page, which
 * keeps it from loading another address and passes the messages on (see `visualShellDocument`).
 *
 * Chat to frame: `code` (the code so far, and whether that is all of it), `theme`, `snapshot` (draw yourself as a
 * picture), `answered` (a form here was already answered), `picked` (the files the host's window gave a form's file
 * field). Frame to chat: `ready`, `size`, `prompt` (the visual sends a message to the chat), `answers` (a form's
 * answers, with the files picked in it), `pickFiles` (a file field asks the host for files), `link`, `picture`.
 */
import { VISUAL_RAMPS, type VisualTheme } from './visualTheme';
import { ELICIT_CSS, ELICIT_RUNTIME } from './visualElicit';

/** Marks the frame's messages apart from any other message the page receives. */
export const VISUAL_MESSAGE = 'ccg-visual';

/** The name of the chat's frame around a visual. The IDE finds a visual's frames by it (ClaudeCodePanel). */
export const VISUAL_FRAME_NAME = 'ccg-visual-frame';

/**
 * Who keeps a visual, and the frames it makes, from loading another address, which would carry whatever it wrote
 * into that address off the computer: the policy of its pages, or the host, which cancels the load. A host that does
 * must be the only one to: JetBrains' browser crashes when a policy is what blocks a frame.
 *
 * A form's file fields follow the same line: with a host, they ask it for its own file window, since the window the
 * JetBrains browser opens comes up behind the IDE.
 */
export type FrameGuard = 'policy' | 'host';

/** Where a visual may load a library or a font from. Nothing else on the network is reachable from its frame. */
export const VISUAL_CDN_HOSTS = [
  'https://cdnjs.cloudflare.com',
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://esm.sh',
];
const FONT_HOSTS = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];

const ICON_STYLESHEET = 'https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@3.34.0/dist/tabler-icons.min.css';

function contentSecurityPolicy(guard: FrameGuard): string {
  const cdn = VISUAL_CDN_HOSTS.join(' ');
  const fonts = FONT_HOSTS.join(' ');
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob: ${cdn}`,
    `style-src 'unsafe-inline' ${cdn} ${fonts}`,
    `img-src data: blob: ${cdn}`,
    `font-src data: ${cdn} ${fonts}`,
    `connect-src ${cdn}`,
    'worker-src blob:',
    "form-action 'none'",
    "base-uri 'none'",
    // Said so that nothing here blocks a frame: unsaid, `default-src 'none'` would.
    ...(guard === 'host' ? ['frame-src * data: blob:'] : []),
  ].join('; ');
}

function rampRules(): string {
  return Object.keys(VISUAL_RAMPS)
    .map((name) => {
      // Paths are left out: they are connectors, which take their own stroke.
      const shape = ['rect', 'circle', 'ellipse', 'polygon'];
      // A hue on a group colours the shapes right under it; on a shape, that shape.
      const shapes = shape.flatMap((tag) => [`.c-${name} > ${tag}`, `${tag}.c-${name}`]).join(',');
      return [
        `${shapes}{fill:var(--ramp-${name}-fill);stroke:var(--ramp-${name}-stroke)}`,
        `.c-${name} > .t,.c-${name} > .th{fill:var(--ramp-${name}-title)}`,
        `.c-${name} > .ts{fill:var(--ramp-${name}-sub)}`,
      ].join('\n');
    })
    .join('\n');
}

/**
 * The base styles a visual starts from: plain elements already look like the chat's, and a diagram has the classes
 * `read_me` names (text sizes, boxes, arrows, hues), so its code only has to say what is particular to it.
 */
const BASE_CSS = `
html,body{margin:0;padding:0;background:transparent}
body{color:var(--text-primary);font-family:var(--font-sans);font-size:16px;line-height:normal;overflow-x:auto;overflow-y:hidden}
#ccg-visual-root{display:flow-root}
*,*::before,*::after{box-sizing:border-box}
p,h1,h2,h3,h4,h5,h6{margin:0}
code,pre,kbd{font-family:var(--font-mono);font-size:13px}
button{height:36px;padding:8px 16px;font:400 14px/1 var(--font-sans);color:var(--text-primary);background:transparent;border:0.5px solid var(--border-strong);border-radius:var(--radius);cursor:pointer}
button:hover{background:var(--fill-ghost-hover)}
button:active{transform:scale(0.98)}
input,select,textarea{font:400 16px var(--font-sans);color:var(--text-primary);background:var(--surface-2);border:0.5px solid var(--border);border-radius:6px;padding:8px 12px}
input,select{height:36px}
select{width:100%;padding:0 12px}
textarea{min-height:80px}
input:hover,select:hover,textarea:hover{border-color:var(--border-strong)}
input:focus-visible,select:focus-visible,textarea:focus-visible,button:focus-visible{outline:2px solid var(--text-accent);outline-offset:1px}
input[type=checkbox],input[type=radio]{height:auto;margin:0;padding:0}
input[type=color]{padding:2px}
input[type=range]{-webkit-appearance:none;appearance:none;height:4px;margin:0;padding:0;border:0;border-radius:2px;background:var(--border)}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:18px;height:18px;border-radius:50%;background:var(--surface-2);border:0.5px solid var(--border-stronger);cursor:pointer}
input[type=range]::-moz-range-thumb{width:18px;height:18px;border-radius:50%;background:var(--surface-2);border:0.5px solid var(--border-stronger);cursor:pointer}
.sr-only{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
svg .t{font-size:14px;fill:var(--text-primary)}
svg .ts{font-size:12px;fill:var(--text-secondary)}
svg .th{font-size:14px;font-weight:500;fill:var(--text-primary)}
svg .box{fill:var(--surface-1);stroke:var(--border-strong)}
svg .node{cursor:pointer}
svg .node:hover{opacity:0.82}
svg .arr{fill:none;stroke:var(--text-muted);stroke-width:1.5}
svg .leader{fill:none;stroke:var(--text-muted);stroke-width:0.5;stroke-dasharray:4 3}
.ccg-new{animation:ccg-visual-in 0.35s ease both}
@keyframes ccg-visual-in{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.ccg-new{animation:none}}
`;

/**
 * The frame's own script. It is written as text, so it is plain old JavaScript with no imports.
 *
 * While the code is arriving, the new tree is laid over the one on screen node by node, so what is already drawn
 * stays put and only what is new appears. Scripts run once, after the code is whole.
 */
const runtimeScript = (guard: FrameGuard) => `
(function () {
  var MARK = '${VISUAL_MESSAGE}';
  var root = document.getElementById('ccg-visual-root');
  var latest = null;
  var finished = null;
  function post(message) { message.mark = MARK; parent.postMessage(message, '*'); }
  window.sendPrompt = function (text) { post({ type: 'prompt', text: String(text) }); };
  window.openLink = function (url) { post({ type: 'link', url: String(url) }); };
  document.addEventListener('click', function (event) {
    var target = event.target;
    var anchor = target && target.closest ? target.closest('a') : null;
    if (!anchor) return;
    var href = anchor.getAttribute('href') || (anchor.href && anchor.href.baseVal) || '';
    if (!href || href.charAt(0) === '#') return;
    event.preventDefault();
    window.openLink(href);
  }, true);

  function syncAttributes(from, to) {
    var i;
    for (i = from.attributes.length - 1; i >= 0; i--) {
      var name = from.attributes[i].name;
      if (!to.hasAttribute(name)) from.removeAttribute(name);
    }
    for (i = 0; i < to.attributes.length; i++) {
      var attr = to.attributes[i];
      if (from.getAttribute(attr.name) !== attr.value) from.setAttribute(attr.name, attr.value);
    }
  }
  function morph(from, to, fade) {
    var next = Array.prototype.slice.call(to.childNodes);
    for (var i = 0; i < next.length; i++) {
      var wanted = next[i];
      var have = from.childNodes[i];
      if (!have) {
        from.appendChild(wanted);
        if (fade && wanted.nodeType === 1 && wanted.nodeName !== 'STYLE' && wanted.nodeName !== 'SCRIPT') wanted.classList.add('ccg-new');
      } else if (have.nodeType !== wanted.nodeType || have.nodeName !== wanted.nodeName) {
        from.replaceChild(wanted, have);
      } else if (have.nodeType === 1) {
        // A node still fading in keeps its class untouched: taking it off and putting it back starts the fade again,
        // and code that arrives faster than the fade would keep everything drawn so far invisible.
        if (have.classList.contains('ccg-new')) wanted.classList.add('ccg-new');
        syncAttributes(have, wanted);
        if (have.nodeName === 'STYLE' || have.nodeName === 'SCRIPT') {
          if (have.textContent !== wanted.textContent) have.textContent = wanted.textContent;
        } else {
          morph(have, wanted, fade);
        }
      } else if (have.nodeValue !== wanted.nodeValue) {
        have.nodeValue = wanted.nodeValue;
      }
    }
    while (from.childNodes.length > next.length) from.removeChild(from.lastChild);
  }

  function runScripts() {
    var scripts = Array.prototype.slice.call(root.querySelectorAll('script'));
    (function run(index) {
      if (index >= scripts.length) { report(); return; }
      var old = scripts[index];
      var script = document.createElement('script');
      for (var i = 0; i < old.attributes.length; i++) script.setAttribute(old.attributes[i].name, old.attributes[i].value);
      script.textContent = old.textContent;
      var external = script.hasAttribute('src');
      if (external) script.onload = script.onerror = function () { run(index + 1); };
      old.parentNode.replaceChild(script, old);
      if (!external) run(index + 1);
    })(0);
  }

  // The icon font is fetched only for a visual that draws an icon.
  var icons = false;
  function loadIcons(code) {
    if (icons || !/\\bti-[a-z]/.test(code)) return;
    icons = true;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '${ICON_STYLESHEET}';
    document.head.appendChild(link);
  }

  function draw(code, done) {
    if (finished !== null && finished === code) return;
    var template = document.createElement('template');
    template.innerHTML = code;
    if (finished !== null) { root.textContent = ''; finished = null; }
    morph(root, template.content, !done);
    loadIcons(code);
    if (done) { finished = code; runScripts(); }
    report();
  }

  var height = -1;
  function report() {
    var next = Math.ceil(Math.max(root.getBoundingClientRect().height, root.scrollHeight));
    if (next === height) return;
    height = next;
    post({ type: 'size', height: next });
  }
  if (window.ResizeObserver) new ResizeObserver(report).observe(root);
  window.addEventListener('load', report);

  function snapshot() {
    var width = Math.ceil(root.scrollWidth);
    var tall = Math.ceil(root.scrollHeight);
    var pad = 16;
    var scale = 2;
    var copy = root.cloneNode(true);
    Array.prototype.forEach.call(copy.querySelectorAll('script'), function (node) { node.remove(); });
    Array.prototype.forEach.call(copy.querySelectorAll('.ccg-new'), function (node) { node.classList.remove('ccg-new'); });
    var drawn = root.querySelectorAll('canvas');
    Array.prototype.forEach.call(copy.querySelectorAll('canvas'), function (node, i) {
      var image = document.createElement('img');
      image.src = drawn[i].toDataURL();
      image.style.width = drawn[i].offsetWidth + 'px';
      image.style.height = drawn[i].offsetHeight + 'px';
      node.parentNode.replaceChild(image, node);
    });
    var page = document.createElement('div');
    page.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    var body = getComputedStyle(document.body);
    page.setAttribute('style', (document.documentElement.getAttribute('style') || '') + ';padding:' + pad + 'px;width:' + (width + pad * 2) + 'px;background:var(--ccg-page);color:var(--text-primary);font-family:var(--font-sans);font-size:' + body.fontSize + ';line-height:' + body.lineHeight);
    var style = document.createElement('style');
    style.textContent = Array.prototype.map.call(document.head.querySelectorAll('style'), function (node) { return node.textContent; }).join('\\n');
    page.appendChild(style);
    page.appendChild(copy);
    var w = width + pad * 2;
    var h = tall + pad * 2;
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><foreignObject width="100%" height="100%">' + new XMLSerializer().serializeToString(page) + '</foreignObject></svg>';
    var image = new Image();
    image.onload = function () {
      try {
        var canvas = document.createElement('canvas');
        canvas.width = w * scale;
        canvas.height = h * scale;
        var context = canvas.getContext('2d');
        context.scale(scale, scale);
        context.drawImage(image, 0, 0);
        post({ type: 'picture', dataUrl: canvas.toDataURL('image/png') });
      } catch (error) {
        post({ type: 'picture', dataUrl: null });
      }
    };
    image.onerror = function () { post({ type: 'picture', dataUrl: null }); };
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  window.addEventListener('message', function (event) {
    var data = event.data;
    if (event.source !== parent || !data || data.mark !== MARK) return;
    if (data.type === 'code') {
      latest = data;
      draw(data.code, data.done);
    } else if (data.type === 'theme') {
      var style = document.documentElement.style;
      for (var name in data.theme.vars) style.setProperty(name, data.theme.vars[name]);
      style.colorScheme = data.theme.dark ? 'dark' : 'light';
    } else if (data.type === 'snapshot') {
      snapshot();
    } else if (data.type === 'answered') {
      window.lockForms();
    } else if (data.type === 'picked') {
      window.pickedFiles(data.field, data.files);
    }
  });
  ${ELICIT_RUNTIME}(post, ${guard === 'host'});
  post({ type: 'ready' });
})();
`;

/** An attribute value inside double quotes. A theme value is CSS, which may hold quotes (font names). */
function attribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function themeStyle(theme: VisualTheme): string {
  const vars = Object.entries(theme.vars)
    .map(([name, value]) => `${name}:${value}`)
    .join(';');
  return `${vars};color-scheme:${theme.dark ? 'dark' : 'light'}`;
}

function head(theme: VisualTheme, code: string): string {
  // The icon font is fetched only for a visual that draws an icon.
  const icons = /\bti-[a-z]/.test(code) ? `<link rel="stylesheet" href="${ICON_STYLESHEET}">` : '';
  return [
    `<!DOCTYPE html><html style="${attribute(themeStyle(theme))}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<style>${BASE_CSS}\n${rampRules()}\n${ELICIT_CSS}</style>`,
    icons,
  ].join('');
}

/**
 * Whether a visual takes colours once and keeps them: a chart on a canvas, or a script that reads the computed
 * styles. Styles that name the theme's variables follow a change of theme by themselves; these only when the
 * visual is drawn again.
 */
export function keepsColours(code: string): boolean {
  return /<canvas[\s/>]|getComputedStyle/i.test(code);
}

/** The empty page a visual is sent into. */
export function visualPageDocument(theme: VisualTheme, guard: FrameGuard = 'policy'): string {
  return [
    `<!DOCTYPE html><html style="${attribute(themeStyle(theme))}"><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(guard)}">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<style>${BASE_CSS}\n${rampRules()}\n${ELICIT_CSS}</style>`,
    `</head><body><div id="ccg-visual-root"></div><script>${runtimeScript(guard)}</script></body></html>`,
  ].join('');
}

/** The wrapper's only script: what the chat says goes in to the visual, what the visual says comes out. */
const RELAY = `
(function () {
  var MARK = '${VISUAL_MESSAGE}';
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.mark !== MARK) return;
    var visual = document.querySelector('iframe').contentWindow;
    if (event.source === parent) {
      // A frame whose colour scheme differs from the page holding it is painted on an opaque sheet.
      if (data.type === 'theme') document.documentElement.style.colorScheme = data.theme.dark ? 'dark' : 'light';
      visual.postMessage(data, '*');
    } else if (event.source === visual) {
      parent.postMessage(data, '*');
    }
  });
})();
`;

/**
 * What the chat's frame holds: a second frame with the visual's page in it. A frame may load another address into
 * itself whatever its own policy says, with no click. Only the policy of the page around it can forbid that, or a
 * host that sees the visual's frame inside the chat's, so the visual runs one frame further in.
 *
 * The policy says nothing else on purpose: the frame inside takes it on top of its own.
 */
export function visualShellDocument(theme: VisualTheme, name = '', guard: FrameGuard = 'policy'): string {
  return [
    `<!DOCTYPE html><html style="color-scheme:${theme.dark ? 'dark' : 'light'}"><head><meta charset="utf-8">`,
    guard === 'policy' ? `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">` : '',
    '<style>html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent}iframe{display:block;width:100%;height:100%;border:0}</style>',
    // The script comes before the frame, so it is listening when the frame first speaks.
    `<script>${RELAY}</script></head><body>`,
    `<iframe sandbox="allow-scripts" title="${attribute(name)}" srcdoc="${attribute(visualPageDocument(theme, guard))}"></iframe>`,
    '</body></html>',
  ].join('');
}

/**
 * A visual as a file that opens on its own in a browser: the same styles and theme, the code in place, and a
 * `sendPrompt` that does nothing, since there is no chat to send to.
 */
export function standaloneVisualDocument(code: string, title: string, theme: VisualTheme): string {
  return [
    head(theme, code),
    `<title>${attribute(title)}</title>`,
    '<style>body{background:var(--ccg-page);padding:16px;overflow:auto}</style>',
    '</head><body><div id="ccg-visual-root">',
    '<script>window.sendPrompt=function(){};window.openLink=function(url){window.open(url,"_blank","noopener")};</script>',
    code,
    '</div></body></html>',
  ].join('');
}
