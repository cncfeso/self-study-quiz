import './webview.css';

// Older Chromium can report support for "gap" in grid but ignore it in flex.
const root = document.documentElement;
if (!CSS.supports('selector(input:not([type=radio], [type=file]))')) {
  root.classList.add('legacy-fields');
}
const probe = document.createElement('div');
probe.style.cssText =
  'display:flex;position:absolute;flex-direction:column;row-gap:1px;visibility:hidden';
probe.append(document.createElement('div'), document.createElement('div'));
document.body.append(probe);
if (probe.scrollHeight !== 1) root.classList.add('legacy-spacing');
probe.remove();
