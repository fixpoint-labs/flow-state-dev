/**
 * Static markup for the flow-state.dev landing page, ported from the
 * "Landing · own your intelligence OS" design canvas (headline: "Harness your AI
 * workforce", hero motion: shape). The starters, "Underneath" and customize
 * sections and the footer keep the versions refined on this site rather than
 * the canvas copies. Rendered by `src/pages/index.tsx`; styles live in
 * `./landing.css`. The animations are inline SVG (SMIL), so they need no client script.
 */
export const landingMarkup = String.raw`<div class="fs-root" style="font-family: 'Space Grotesk', system-ui, sans-serif; color: #1b1a15;">
<div class="fs-page">

<div class="fs-dark">
<header class="fs-header" style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 24px; padding: 18px 28px;">
<a href="/" style="display: flex; align-items: center; gap: 10px; text-decoration: none; min-height: 44px;">
<svg viewBox="0 0 150 90" aria-hidden="true" style="display: block; width: 44px; height: auto; overflow: visible;"><g fill="none" stroke="rgba(236,231,218,.55)" stroke-width="1.6" stroke-dasharray="3 5"><path d="M0 45 H31"><animate attributeName="stroke-dashoffset" from="0" to="-16" dur="0.8s" repeatCount="indefinite"></animate></path><path d="M119 45 H150"><animate attributeName="stroke-dashoffset" from="0" to="-16" dur="0.8s" repeatCount="indefinite"></animate></path><path d="M0 18 C40 18 50 12 75 12 C100 12 110 18 150 18"><animate attributeName="stroke-dashoffset" from="0" to="-16" dur="0.8s" repeatCount="indefinite"></animate></path><path d="M0 72 C40 72 50 78 75 78 C100 78 110 72 150 72"><animate attributeName="stroke-dashoffset" from="0" to="-16" dur="0.8s" repeatCount="indefinite"></animate></path></g><g fill="none" stroke="#f4f1e4" stroke-width="6"><path d="M31 45 Q53 7 75 45 Q53 83 31 45 Z"></path><path d="M53 45 Q75 7 97 45 Q75 83 53 45 Z"></path><path d="M75 45 Q97 7 119 45 Q97 83 75 45 Z"></path></g></svg>
<span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 14px; font-weight: 600; color: #f4f1e4;">flow-state.dev</span>
</a>
<div class="fs-doors" role="group" aria-label="Choose your door"><a href="https://www.flow-state.build">For everyone <span>.build</span></a><a class="on" href="/" aria-current="page">For developers <span>.dev</span></a></div>
<nav class="fs-nav" aria-label="Main" style="display: flex; flex-wrap: wrap; align-items: center; gap: 4px 22px; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 12.5px; font-weight: 500;">
<a href="/docs/start/what-flow-state-is" style="padding: 12px 0;">Docs</a>
<a href="#starters" style="padding: 12px 0;">Starters</a>
<a href="https://github.com/fixpoint-labs/flow-state-dev" style="padding: 12px 0;">GitHub ↗</a>
</nav>
<details class="fs-menu">
<summary aria-label="Menu"><svg viewBox="0 0 20 14" aria-hidden="true" style="display: block; width: 20px; height: 14px;"><path d="M0 1 H20 M0 7 H20 M0 13 H20" stroke="currentColor" stroke-width="1.8"></path></svg></summary>
<div class="fs-menu-panel">
<nav class="fs-nav" aria-label="Main">
<a href="/docs/start/what-flow-state-is">Docs</a>
<a href="#starters">Starters</a>
<a href="https://github.com/fixpoint-labs/flow-state-dev">GitHub ↗</a>
</nav>
<div class="fs-doors" role="group" aria-label="Choose your door"><a href="https://www.flow-state.build">For everyone <span>.build</span></a><a class="on" href="/" aria-current="page">For developers <span>.dev</span></a></div>
</div>
</details>
</header>

<section class="fs-sheet fs-hero" aria-labelledby="hero-title">
<div class="fs-rail" aria-hidden="true">00 — FLOW STATE</div>
<div class="fs-body fs-hero-body" style="display: flex; flex-wrap: wrap; gap: 40px; padding-top: 56px; padding-bottom: 56px;">
<div class="fs-hero-text" style="flex: 999 1 520px; min-width: 0; display: flex; flex-direction: column; gap: 24px;">
<div class="fs-hero-tags" style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px;">
<p class="fs-hero-tagline" style="margin: 0; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .16em; text-transform: uppercase; color: #a6a08f;">Early preview · Open source · TypeScript · Any model · Web-based</p>
</div>

<h1 id="hero-title" class="fs-h1" style="margin: 0; font-size: 58px; line-height: 1.12; letter-spacing: -0.04em; font-weight: 700; text-wrap: pretty; max-width: 654px; color: #f4f1e4;">Harness your <span style="background: #e8f551; color: #1b1a15; padding: 0 .08em; box-decoration-break: clone; -webkit-box-decoration-break: clone;">AI workforce.</span></h1>
<p class="fs-desk" style="margin: 0; font-size: 16.5px; line-height: 1.6; color: #cbc5b5; max-width: 600px;">Build your own harness, from one agent to a whole workforce, shaped to how your team works, on any model, at a cost you control.</p>
<p class="fs-mob" style="margin: 0; font-size: 16.5px; line-height: 1.6; color: #cbc5b5;">Your own harness, from one agent to a whole workforce, on any model, at a cost you control.</p>
<div class="fs-hero-ctas" style="display: flex; flex-wrap: wrap; gap: 10px;">
<a class="fs-btn fs-btn-bone fs-btn-mark" href="#starters">Pick a starter →</a>
<a class="fs-btn fs-btn-ghost" href="/docs/start/what-flow-state-is">Read the docs</a>
</div>
<div class="fs-hero-install" style="display: flex; flex-direction: column; gap: 8px; padding-top: 4px;">
<span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 10.5px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: #8d8777;">Or add it to an app you have</span>
<div style="display: inline-flex; align-self: flex-start; max-width: 100%; overflow-x: auto; align-items: center; gap: 12px; min-height: 44px; box-sizing: border-box; padding: 12px 18px; background: #1c1b15; border: 1px solid rgba(236,231,218,.3); font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 13px; font-weight: 500; color: #ece7da;">
<span aria-hidden="true" style="color: #8d8777;">$</span><code style="font-family: inherit; white-space: nowrap;">pnpm add @flow-state-dev/core @flow-state-dev/engine zod@3</code>
</div>
</div>
</div>

<div class="fs-hero-art" style="flex: 1 1 440px; min-width: 0; align-self: center; display: flex; flex-direction: column; gap: 14px;">

<svg viewBox="0 0 460 320" role="img" aria-label="One person sends a request into a system; the system reshapes itself from an off-the-shelf line into a process fitted to them, and finished work stacks up on the other side" style="display: block; width: 100%; height: auto;">
<path d="M84 160 H111" stroke="rgba(236,231,218,.55)" stroke-width="1.1" stroke-dasharray="4 4"><animate attributeName="stroke-dashoffset" from="0" to="-16" dur="0.9s" repeatCount="indefinite"></animate></path>
<line x1="115" y1="160" x2="150" y2="160" stroke="rgba(236,231,218,.5)" stroke-width="1.1"><animate attributeName="x1" values="115;115;118;118;115" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y1" values="160;160;160;160;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="x2" values="150;150;178;178;150" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y2" values="160;160;92;92;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></line>
<line x1="115" y1="160" x2="185" y2="160" stroke="rgba(236,231,218,.5)" stroke-width="1.1"><animate attributeName="x1" values="115;115;118;118;115" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y1" values="160;160;160;160;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="x2" values="185;185;178;178;185" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y2" values="160;160;228;228;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></line>
<line x1="150" y1="160" x2="220" y2="160" stroke="rgba(236,231,218,.5)" stroke-width="1.1"><animate attributeName="x1" values="150;150;178;178;150" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y1" values="160;160;92;92;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="x2" values="220;220;248;248;220" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y2" values="160;160;58;58;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></line>
<line x1="150" y1="160" x2="255" y2="160" stroke="rgba(236,231,218,.5)" stroke-width="1.1"><animate attributeName="x1" values="150;150;178;178;150" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y1" values="160;160;92;92;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="x2" values="255;255;248;248;255" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y2" values="160;160;160;160;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></line>
<line x1="185" y1="160" x2="255" y2="160" stroke="rgba(236,231,218,.5)" stroke-width="1.1"><animate attributeName="x1" values="185;185;178;178;185" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y1" values="160;160;228;228;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="x2" values="255;255;248;248;255" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y2" values="160;160;160;160;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></line>
<line x1="185" y1="160" x2="290" y2="160" stroke="rgba(236,231,218,.5)" stroke-width="1.1"><animate attributeName="x1" values="185;185;178;178;185" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y1" values="160;160;228;228;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="x2" values="290;290;248;248;290" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y2" values="160;160;262;262;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></line>
<line x1="220" y1="160" x2="325" y2="160" stroke="rgba(236,231,218,.5)" stroke-width="1.1"><animate attributeName="x1" values="220;220;248;248;220" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y1" values="160;160;58;58;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="x2" values="325;325;330;330;325" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y2" values="160;160;160;160;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></line>
<line x1="255" y1="160" x2="325" y2="160" stroke="rgba(236,231,218,.5)" stroke-width="1.1"><animate attributeName="x1" values="255;255;248;248;255" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y1" values="160;160;160;160;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="x2" values="325;325;330;330;325" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y2" values="160;160;160;160;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></line>
<line x1="290" y1="160" x2="325" y2="160" stroke="rgba(236,231,218,.5)" stroke-width="1.1"><animate attributeName="x1" values="290;290;248;248;290" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y1" values="160;160;262;262;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="x2" values="325;325;330;330;325" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y2" values="160;160;160;160;160" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></line>
<rect x="108" y="153" width="14" height="14" fill="#141310" stroke="#f4f1e4" stroke-width="1.3"><animate attributeName="x" values="108;108;111;111;108" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y" values="153;153;153;153;153" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></rect>
<rect x="143" y="153" width="14" height="14" fill="#141310" stroke="#f4f1e4" stroke-width="1.3"><animate attributeName="x" values="143;143;171;171;143" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y" values="153;153;85;85;153" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></rect>
<rect x="178" y="153" width="14" height="14" fill="#141310" stroke="#f4f1e4" stroke-width="1.3"><animate attributeName="x" values="178;178;171;171;178" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y" values="153;153;221;221;153" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></rect>
<rect x="213" y="153" width="14" height="14" fill="#141310" stroke="#f4f1e4" stroke-width="1.3"><animate attributeName="x" values="213;213;241;241;213" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y" values="153;153;51;51;153" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></rect>
<rect x="248" y="153" width="14" height="14" fill="#141310" stroke="#f4f1e4" stroke-width="1.3"><animate attributeName="x" values="248;248;241;241;248" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y" values="153;153;153;153;153" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></rect>
<rect x="283" y="153" width="14" height="14" fill="#141310" stroke="#f4f1e4" stroke-width="1.3"><animate attributeName="x" values="283;283;241;241;283" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y" values="153;153;255;255;153" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></rect>
<rect x="318" y="153" width="14" height="14" fill="#e8f551" stroke="#f4f1e4" stroke-width="1.3"><animate attributeName="x" values="318;318;323;323;318" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate><animate attributeName="y" values="153;153;153;153;153" keyTimes="0;0.18;0.34;0.88;1" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" dur="10s" repeatCount="indefinite"></animate></rect>
<circle r="3.5" fill="#e8f551" opacity="0"><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.36;0.4;0.86;0.88;1" dur="10s" repeatCount="indefinite"></animate><animateMotion path="M118 160 L178 92 L248 58 L330 160" dur="1.6s" begin="0.0s" repeatCount="indefinite"></animateMotion></circle>
<circle r="3.5" fill="#e8f551" opacity="0"><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.36;0.4;0.86;0.88;1" dur="10s" repeatCount="indefinite"></animate><animateMotion path="M118 160 L178 228 L248 262 L330 160" dur="1.6s" begin="0.4s" repeatCount="indefinite"></animateMotion></circle>
<circle r="3.5" fill="#e8f551" opacity="0"><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.36;0.4;0.86;0.88;1" dur="10s" repeatCount="indefinite"></animate><animateMotion path="M118 160 L178 92 L248 160 L330 160" dur="1.6s" begin="0.8s" repeatCount="indefinite"></animateMotion></circle>
<circle r="3.5" fill="#e8f551" opacity="0"><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.36;0.4;0.86;0.88;1" dur="10s" repeatCount="indefinite"></animate><animateMotion path="M118 160 L178 228 L248 160 L330 160" dur="1.6s" begin="1.2000000000000002s" repeatCount="indefinite"></animateMotion></circle>
<g opacity="0"><path d="M337 160 C360 160 360 57 384 57" fill="none" stroke="rgba(236,231,218,.35)" stroke-width="1"></path><rect x="386" y="50" width="66" height="14" fill="#1c1b15" stroke="rgba(236,231,218,.6)" stroke-width="1"></rect><path d="M392 57 l3 3 l6 -6" fill="none" stroke="#e8f551" stroke-width="1.4"></path><path d="M406 57 H436" stroke="rgba(236,231,218,.55)" stroke-width="1.2"></path><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.400;0.430;0.88;0.92;1" dur="10s" repeatCount="indefinite"></animate></g>
<g opacity="0"><path d="M337 160 C360 160 360 87 384 87" fill="none" stroke="rgba(236,231,218,.35)" stroke-width="1"></path><rect x="386" y="80" width="66" height="14" fill="#1c1b15" stroke="rgba(236,231,218,.6)" stroke-width="1"></rect><path d="M392 87 l3 3 l6 -6" fill="none" stroke="#e8f551" stroke-width="1.4"></path><path d="M406 87 H430" stroke="rgba(236,231,218,.55)" stroke-width="1.2"></path><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.455;0.485;0.88;0.92;1" dur="10s" repeatCount="indefinite"></animate></g>
<g opacity="0"><path d="M337 160 C360 160 360 117 384 117" fill="none" stroke="rgba(236,231,218,.35)" stroke-width="1"></path><rect x="386" y="110" width="66" height="14" fill="#1c1b15" stroke="rgba(236,231,218,.6)" stroke-width="1"></rect><path d="M392 117 l3 3 l6 -6" fill="none" stroke="#e8f551" stroke-width="1.4"></path><path d="M406 117 H424" stroke="rgba(236,231,218,.55)" stroke-width="1.2"></path><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.510;0.540;0.88;0.92;1" dur="10s" repeatCount="indefinite"></animate></g>
<g opacity="0"><path d="M337 160 C360 160 360 147 384 147" fill="none" stroke="rgba(236,231,218,.35)" stroke-width="1"></path><rect x="386" y="140" width="66" height="14" fill="#1c1b15" stroke="rgba(236,231,218,.6)" stroke-width="1"></rect><path d="M392 147 l3 3 l6 -6" fill="none" stroke="#e8f551" stroke-width="1.4"></path><path d="M406 147 H436" stroke="rgba(236,231,218,.55)" stroke-width="1.2"></path><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.565;0.595;0.88;0.92;1" dur="10s" repeatCount="indefinite"></animate></g>
<g opacity="0"><path d="M337 160 C360 160 360 177 384 177" fill="none" stroke="rgba(236,231,218,.35)" stroke-width="1"></path><rect x="386" y="170" width="66" height="14" fill="#1c1b15" stroke="rgba(236,231,218,.6)" stroke-width="1"></rect><path d="M392 177 l3 3 l6 -6" fill="none" stroke="#e8f551" stroke-width="1.4"></path><path d="M406 177 H430" stroke="rgba(236,231,218,.55)" stroke-width="1.2"></path><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.620;0.650;0.88;0.92;1" dur="10s" repeatCount="indefinite"></animate></g>
<g opacity="0"><path d="M337 160 C360 160 360 207 384 207" fill="none" stroke="rgba(236,231,218,.35)" stroke-width="1"></path><rect x="386" y="200" width="66" height="14" fill="#1c1b15" stroke="rgba(236,231,218,.6)" stroke-width="1"></rect><path d="M392 207 l3 3 l6 -6" fill="none" stroke="#e8f551" stroke-width="1.4"></path><path d="M406 207 H424" stroke="rgba(236,231,218,.55)" stroke-width="1.2"></path><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.675;0.705;0.88;0.92;1" dur="10s" repeatCount="indefinite"></animate></g>
<g opacity="0"><path d="M337 160 C360 160 360 237 384 237" fill="none" stroke="rgba(236,231,218,.35)" stroke-width="1"></path><rect x="386" y="230" width="66" height="14" fill="#1c1b15" stroke="rgba(236,231,218,.6)" stroke-width="1"></rect><path d="M392 237 l3 3 l6 -6" fill="none" stroke="#e8f551" stroke-width="1.4"></path><path d="M406 237 H436" stroke="rgba(236,231,218,.55)" stroke-width="1.2"></path><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.730;0.760;0.88;0.92;1" dur="10s" repeatCount="indefinite"></animate></g>
<g opacity="0"><path d="M337 160 C360 160 360 267 384 267" fill="none" stroke="rgba(236,231,218,.35)" stroke-width="1"></path><rect x="386" y="260" width="66" height="14" fill="#1c1b15" stroke="rgba(236,231,218,.6)" stroke-width="1"></rect><path d="M392 267 l3 3 l6 -6" fill="none" stroke="#e8f551" stroke-width="1.4"></path><path d="M406 267 H430" stroke="rgba(236,231,218,.55)" stroke-width="1.2"></path><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.785;0.815;0.88;0.92;1" dur="10s" repeatCount="indefinite"></animate></g>
<rect x="10" y="140" width="74" height="40" fill="#e8f551" stroke="#1b1a15" stroke-width="1.2"></rect><text x="47" y="164" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="11" font-weight="600" letter-spacing=".1em">YOU</text>
<text x="222" y="306" text-anchor="middle" fill="#a6a08f" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="500" letter-spacing=".12em">OFF THE SHELF<animate attributeName="opacity" values="1;1;0;0;1" keyTimes="0;0.2;0.28;0.9;1" dur="10s" repeatCount="indefinite"></animate></text>
<text x="222" y="306" text-anchor="middle" fill="#f4f1e4" opacity="0" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="500" letter-spacing=".12em">SHAPED TO YOUR PROCESS<animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.26;0.34;0.88;0.94;1" dur="10s" repeatCount="indefinite"></animate></text>
<text x="419" y="34" text-anchor="middle" fill="#a6a08f" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="500" letter-spacing=".12em">DONE</text>
</svg>
</div>
</div>
</section>
</div>

<section class="fs-sheet" aria-labelledby="loop-title">
<div class="fs-rail" aria-hidden="true">01 — OWN IT</div>
<div class="fs-body" style="display: flex; flex-wrap: wrap; gap: 32px 48px; align-items: center;">
<div style="flex: 1 1 340px; min-width: 0; display: flex; flex-direction: column; gap: 14px;">
<h2 id="loop-title" style="margin: 0; font-size: 34px; line-height: 1.08; letter-spacing: -0.035em; font-weight: 700; text-wrap: pretty;">Today's harness is someone else's product.</h2>
<p style="margin: 0; font-size: 15px; line-height: 1.6; color: #3d3a32; max-width: 480px;">Claude Code, Codex and Grok Bot are impressive, sub-agents and all. But you work inside their UX, on their models, with their memory, and you wait for them to ship the feature you need. There's no deterministic step and no hybrid flow. Customizing them means adding extensions like skills, and each one usually means more token spend.</p>
</div>
<div style="flex: 1 1 440px; min-width: 0;"><svg viewBox="0 0 460 300" role="img" aria-label="Your work goes into someone else's sealed harness: an agent with sub-agents inside, on their UX, models, memory and roadmap; the only way in is their extensions, like skills" style="display: block; width: 100%; height: auto;">
<text x="70" y="30" text-anchor="middle" fill="#57544a" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">THEIR UX</text><text x="390" y="30" text-anchor="middle" fill="#57544a" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">THEIR MODELS</text><text x="70" y="268" text-anchor="middle" fill="#57544a" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">THEIR MEMORY</text><text x="390" y="268" text-anchor="middle" fill="#57544a" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">THEIR ROADMAP</text>
<rect x="90" y="50" width="280" height="200" fill="rgba(27,26,21,.05)" stroke="#1b1a15" stroke-width="1.6"></rect>
<text x="102" y="68" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">THEIR HARNESS</text>
<g transform="translate(346 56)"><rect x="0" y="6" width="14" height="10" fill="#1b1a15"></rect><path d="M3 6 V3 a4 4 0 0 1 8 0 V6" fill="none" stroke="#1b1a15" stroke-width="1.5"></path></g>
<rect x="190" y="92" width="80" height="26" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><text x="230.0" y="108.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">AGENT</text><path d="M230 118 C230 140 150 140 150 160" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><path d="M230 118 V160" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><path d="M230 118 C230 140 310 140 310 160" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><rect x="115" y="160" width="70" height="24" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><text x="150.0" y="175.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">SUB-AGENT</text><rect x="195" y="160" width="70" height="24" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><text x="230.0" y="175.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">SUB-AGENT</text><rect x="275" y="160" width="70" height="24" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><text x="310.0" y="175.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">SUB-AGENT</text>
<rect x="150" y="214" width="160" height="24" fill="#e8f551" stroke="#1b1a15" stroke-width="1.2"></rect><text x="230.0" y="229.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">EXTENSIONS</text>
<path d="M10 226 H150" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><text x="10" y="216" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">YOUR WORK</text>
<circle r="5" fill="#1b1a15"><animateMotion dur="4s" repeatCount="indefinite" path="M10 226 H150 M230 214 V118"></animateMotion></circle>
<text x="230" y="294" text-anchor="middle" fill="#6e6a5e" font-family="IBM Plex Mono, monospace" font-size="9" letter-spacing=".1em">EVERY CUSTOMIZATION IS MORE AGENT RUNS</text>
</svg></div>
</div>
</section>

<section class="fs-band" aria-labelledby="own-title" style="background: #141310; color: #f4f1e4; border-top: 1px solid #1b1a15;">
<div style="padding: 64px 34px; display: flex; flex-direction: column; gap: 28px; max-width: 1040px;">
<p style="margin: 0; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .18em; text-transform: uppercase;">Own it</p>
<h2 id="own-title" class="fs-loud" style="margin: 0; font-family: Archivo, 'Space Grotesk', sans-serif; font-size: 72px; line-height: 0.98; letter-spacing: -0.02em; font-weight: 900; text-transform: uppercase">Stop renting <span style="background: #e8f551; color: #1b1a15; padding: 0 .08em; box-decoration-break: clone; -webkit-box-decoration-break: clone;">your AI harness.</span></h2>
<p style="margin: 0; font-size: 16.5px; line-height: 1.6; max-width: 640px;">Anyone can build software now. So why rent your company's work OS from the AI labs that already sell you the model? Subscriptions hide what it really costs. Fit the system to your process instead, on software you own, and control both the cost and the workflow.</p>
<p style="margin: 0; font-size: 16.5px; line-height: 1.6; max-width: 640px;">Own it, without starting from scratch. Flow State is open, pluggable and remixable, and it sits on a foundation that keeps getting better. Upgrades and new features ship to everyone who builds on it, and every change you make stays yours.</p>
<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; border-top: 1px solid rgba(244,241,228,.3); padding-top: 22px;">
<div style="display: flex; flex-direction: column; gap: 6px;">
<span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em;">01</span>
<h3 style="margin: 0; font-size: 17px; letter-spacing: -0.02em; font-weight: 700;">The best model changes every few weeks.</h3>
<p style="margin: 0; font-size: 14px; line-height: 1.6; opacity: .82;">Switch per block or per task the day a better one ships.</p>
</div>
<div style="display: flex; flex-direction: column; gap: 6px;">
<span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em;">02</span>
<h3 style="margin: 0; font-size: 17px; letter-spacing: -0.02em; font-weight: 700;">Your data stays in systems you run.</h3>
<p style="margin: 0; font-size: 14px; line-height: 1.6; opacity: .82;">The layer that reads every document should be one you control.</p>
</div>
<div style="display: flex; flex-direction: column; gap: 6px;">
<span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em;">03</span>
<h3 style="margin: 0; font-size: 17px; letter-spacing: -0.02em; font-weight: 700;">Pay for intelligence only where it earns it.</h3>
<p style="margin: 0; font-size: 14px; line-height: 1.6; opacity: .82;">Deterministic steps run as code. Models and agents run where they make the difference.</p>
</div>
</div>
</div>
</section>

<section id="starters" class="fs-sheet" aria-labelledby="start-title">
<div class="fs-rail" aria-hidden="true">02 — STARTERS</div>
<div class="fs-body" style="display: flex; flex-direction: column; gap: 22px;">
<div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px 24px; border-bottom: 1px solid #1b1a15; padding-bottom: 12px;">
<h2 id="start-title" style="margin: 0; font-size: 30px; line-height: 1.1; letter-spacing: -0.03em; font-weight: 700;">Start from a working app, not a blank page.</h2>
<span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: #57544a;">2 starters · 1 backend</span>
</div>
<p style="margin: 0; font-size: 14.5px; line-height: 1.6; color: #3d3a32; max-width: 660px;">Pick the experience closest to what you're building and make it yours. Every app here runs on the same backend; only the UI is different.</p>
<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px;">

<article style="background: #f8f6f0; border: 1.4px solid #1b1a15; display: flex; flex-direction: column;">
<div aria-hidden="true" style="height: 200px; box-sizing: border-box; overflow: hidden; border-bottom: 1px solid rgba(27,26,21,.25); padding: 16px; display: flex; gap: 10px; background: #fcfbf7; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px;">
<div style="flex: 0 0 96px; display: flex; flex-direction: column; gap: 6px;">
<div style="border: 1px solid rgba(27,26,21,.45); padding: 5px 6px;">● research</div>
<div style="border: 1px solid rgba(27,26,21,.45); padding: 5px 6px;">● inbox</div>
<div style="border: 1px dashed #1b1a15; padding: 5px 6px;">+ teammate</div>
</div>
<div style="flex: 1 1 0; border: 1px solid rgba(27,26,21,.45); padding: 8px; display: flex; flex-direction: column; gap: 6px; color: #57544a;">
<div class="fs-p fs-l1">research finished the weekly brief.</div>
<div class="fs-p fs-l2">inbox has 2 drafts for you to approve.</div>
<div style="margin-top: auto; border-top: 1px solid rgba(27,26,21,.25); padding-top: 6px;">message your team…<span class="fs-caret" aria-hidden="true">▍</span></div>
</div>
</div>
<div style="padding: 18px; display: flex; flex-direction: column; gap: 10px; flex-grow: 1;">
<div style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 10.5px; font-weight: 500; letter-spacing: .14em; color: #57544a;">STARTER · TEAMMATES</div>
<h3 style="margin: 0; font-size: 19px; letter-spacing: -0.02em; font-weight: 700;">Grok Bot–style proactive team</h3>
<p style="margin: 0; font-size: 14px; line-height: 1.6; color: #3d3a32;">Teammates that work in the background on schedules and triggers, and check in when they need you.</p>
<div style="margin-top: auto; padding-top: 6px;"><a class="fs-btn fs-btn-line" href="https://github.com/fixpoint-labs/flow-state-dev">Use this starter →</a></div>
</div>
</article>

<article style="background: #f8f6f0; border: 1.4px solid #1b1a15; display: flex; flex-direction: column;">
<div aria-hidden="true" style="height: 200px; box-sizing: border-box; overflow: hidden; border-bottom: 1px solid rgba(27,26,21,.25); padding: 16px; background: #fcfbf7; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; display: flex; flex-direction: column; gap: 6px; color: #57544a;">
<div class="fs-p fs-l0" style="color: #1b1a15;">› add rate limiting to the API</div>
<div class="fs-p fs-l1">reading 4 files · planning</div>
<div class="fs-p fs-l2" style="padding-left: 12px; border-left: 1px solid rgba(27,26,21,.3);">sub-agent: write tests<br>sub-agent: update docs</div>
<div class="fs-p fs-l3" style="border: 1px solid #1b1a15; padding: 5px 6px; align-self: flex-start; color: #1b1a15;">approve edit to server.ts?</div>
</div>
<div style="padding: 18px; display: flex; flex-direction: column; gap: 10px; flex-grow: 1;">
<div style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 10.5px; font-weight: 500; letter-spacing: .14em; color: #57544a;">STARTER · AGENT</div>
<h3 style="margin: 0; font-size: 19px; letter-spacing: -0.02em; font-weight: 700;">Claude Code–style agent</h3>
<p style="margin: 0; font-size: 14px; line-height: 1.6; color: #3d3a32;">One conversation driving an agent loop, with sub-agents for parallel work and approvals in line, on any provider's model.</p>
<div style="margin-top: auto; padding-top: 6px;"><a class="fs-btn fs-btn-line" href="https://github.com/fixpoint-labs/flow-state-dev">Use this starter →</a></div>
</div>
</article>

</div>
<article style="background: transparent; border: 1.2px dashed #1b1a15; display: flex; flex-wrap: wrap;">
<div style="flex: 1 1 340px; min-width: 0; box-sizing: border-box; padding: 18px; display: flex; flex-direction: column; gap: 10px;">
<div style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 10.5px; font-weight: 500; letter-spacing: .14em; color: #57544a;">COMING SOON · SHIFT MANAGER</div>
<div style="display: flex; align-items: center; gap: 12px;"><svg viewBox="0 0 150 90" aria-hidden="true" style="display: block; width: 64px; height: auto; overflow: visible; flex: none;"><path d="M31 24 Q75 -4 119 24" fill="none" stroke="rgba(27,26,21,.4)" stroke-width="1.4" stroke-dasharray="2 3"></path><path d="M31 45 Q53 7 75 45 Q53 83 31 45 Z" fill="#f8f6f0"></path><path d="M53 45 Q75 7 97 45 Q75 83 53 45 Z" fill="#d9cfb2"></path><path d="M75 45 Q97 7 119 45 Q97 83 75 45 Z" fill="#16150f"></path><g fill="none" stroke="#1b1a15" stroke-width="4"><path d="M31 45 Q53 7 75 45 Q53 83 31 45 Z"></path><path d="M53 45 Q75 7 97 45 Q75 83 53 45 Z"></path><path d="M75 45 Q97 7 119 45 Q97 83 75 45 Z"></path></g><circle r="5" fill="#1b1a15"><animateMotion dur="24s" repeatCount="indefinite" path="M31 24 Q75 -4 119 24"></animateMotion></circle></svg><h3 style="margin: 0; font-size: 19px; letter-spacing: -0.02em; font-weight: 700;">A workforce that runs overnight</h3></div>
<p style="margin: 0; font-size: 14px; line-height: 1.6; color: #3d3a32;">Make the decisions during the day shift; the fleet runs overnight, and any calls it had to make itself are ready for review in the morning. Built on the same backend as the starters.</p>
<div style="margin-top: auto; padding-top: 6px;"><a class="fs-btn fs-btn-line" href="https://github.com/fixpoint-labs/flow-state-dev">Follow along on GitHub ↗</a></div>
</div>
<div aria-hidden="true" style="flex: 1 1 340px; min-width: 0; padding: 16px; background: rgba(252,251,247,.6); border-left: 1px dashed rgba(27,26,21,.45); font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; display: flex; flex-direction: column; gap: 8px; color: #57544a;">

<div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px;">
<div class="fs-p fs-l0" style="border: 1px solid #1b1a15; padding: 6px;"><div style="color: #1b1a15; font-weight: 600;">3</div>waiting on you</div>
<div class="fs-p fs-l1" style="border: 1px solid rgba(27,26,21,.45); padding: 6px;"><div style="color: #1b1a15; font-weight: 600;">42</div>running</div>
<div class="fs-p fs-l2" style="border: 1px dashed #1b1a15; padding: 6px;"><div style="color: #1b1a15; font-weight: 600;">118</div>queued tonight</div>
</div>
<div class="fs-p fs-l3" style="border-top: 1px solid rgba(27,26,21,.25); padding-top: 8px;">overnight: 2 two-way-door calls made · ready for review</div>
</div>
</article>
<div><a class="fs-btn fs-btn-line" href="/docs/start/what-flow-state-is">See what else you can build →</a></div>
</div>
</section>

<section class="fs-sheet" aria-labelledby="flow-title" style="background: #e7e2d5;">
<div class="fs-rail" aria-hidden="true" style="color: #57544a;">03 — FLOW</div>
<div class="fs-body" style="display: flex; flex-wrap: wrap; gap: 32px 48px; align-items: center;">
<div style="flex: 1 1 340px; min-width: 0; display: flex; flex-direction: column; gap: 14px;">

<h2 id="flow-title" style="margin: 0; font-size: 34px; line-height: 1.08; letter-spacing: -0.035em; font-weight: 700; text-wrap: pretty;">Your flow fits your process.</h2>
<p style="margin: 0; font-size: 15px; line-height: 1.6; color: #3d3a32; max-width: 480px;">Build the process as a graph and choose what runs each step: plain code where the work is deterministic, a small model where it's cheap, a full agent like Claude Code only where it earns its cost, and a person where it matters. Bring the subscriptions you already have.</p>
</div>
<div style="flex: 1 1 440px; min-width: 0;"><svg viewBox="0 0 460 300" role="img" aria-label="A loop becomes one step in a graph: plan, two builds in parallel, a review that can send work back, a person approves, then it ships" style="display: block; width: 100%; height: auto;">
<path d="M74 150 C92 150 92 85 110 85" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><path d="M74 150 C92 150 92 215 110 215" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><path d="M224 85 C240 85 240 150 256 150" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><path d="M224 215 C240 215 240 150 256 150" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><path d="M326 150 C340 150 340 85 352 85" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><path d="M400 100 V200" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path>
<path d="M291 165 C291 250 250 262 224 228" fill="none" stroke="#1b1a15" stroke-width="1" stroke-dasharray="2 4"></path><text x="262" y="262" fill="#57544a" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">RETRY</text>
<rect x="10" y="135" width="64" height="30" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><text x="42.0" y="153.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">PLAN</text>
<rect x="110" y="70" width="114" height="30" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><circle cx="124" cy="85" r="5.5" fill="none" stroke="#1b1a15" stroke-width="1.1"></circle><path d="M129.5 82 l2 3.5 l-4 0 z" fill="#1b1a15"></path><text x="176" y="88.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">CLAUDE CODE</text>
<rect x="110" y="200" width="114" height="30" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><text x="124" y="218.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">{ }</text><text x="176" y="218.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">RUN TESTS</text>
<rect x="256" y="135" width="70" height="30" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><text x="291.0" y="153.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">REVIEW</text><rect x="352" y="70" width="96" height="30" fill="#e8f551" stroke="#1b1a15" stroke-width="1.3"></rect><text x="400.0" y="88.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">YOU APPROVE</text><rect x="352" y="200" width="96" height="30" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><text x="400.0" y="218.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">SHIP</text>
<circle r="5" fill="#1b1a15"><animateMotion dur="5s" repeatCount="indefinite" path="M74 150 C92 150 92 85 110 85 H224 C240 85 240 150 256 150 H326 C340 150 340 85 352 85 H400 V200"></animateMotion></circle>
<text x="10" y="290" fill="#6e6a5e" font-family="IBM Plex Mono, monospace" font-size="9" letter-spacing=".1em">CODE · SMALL MODEL · FULL AGENT · PERSON, PER STEP</text>
</svg></div>
</div>
</section>

<section class="fs-sheet" aria-labelledby="wf-title">
<div class="fs-rail" aria-hidden="true">04 — WORKFORCE</div>
<div class="fs-body" style="display: flex; flex-wrap: wrap; gap: 32px 48px; align-items: center;">
<div style="flex: 1 1 340px; min-width: 0; display: flex; flex-direction: column; gap: 14px;">

<h2 id="wf-title" style="margin: 0; font-size: 34px; line-height: 1.08; letter-spacing: -0.035em; font-weight: 700; text-wrap: pretty;">A workforce is many flows, working together.</h2>
<p style="margin: 0; font-size: 15px; line-height: 1.6; color: #3d3a32; max-width: 480px;">Each flow becomes a worker you can assign. Workers share a task board, state and memory in your own stores, message each other, and bring questions to you and the people you work with. Run it locally or in the cloud, for one person, a team, or many orgs.</p>
</div>
<div style="flex: 1 1 440px; min-width: 0;"><svg viewBox="0 0 470 300" role="img" aria-label="Many flows work as a workforce: tasks move across a shared board from to do to done while support, billing, research and Claude Code workers take them, and a question routes to you and your teammate" style="display: block; width: 100%; height: auto;">
<rect x="10" y="20" width="290" height="270" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><text x="20" y="40" fill="#57544a" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">TO DO</text><text x="115" y="40" fill="#57544a" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">WORKING</text><text x="210" y="40" fill="#57544a" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">DONE</text><path d="M105 30 V280 M200 30 V280" stroke="rgba(27,26,21,.25)" stroke-width="1"></path><g><rect x="20" y="52" width="76" height="16" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1"></rect><path d="M26 60 H60" stroke="rgba(27,26,21,.55)" stroke-width="1.2"></path><animateTransform attributeName="transform" type="translate" values="0 0;0 0;95 0;95 0;190 0;190 0" keyTimes="0;0.12;0.3;0.6;0.78;1" dur="6s" begin="-0s" repeatCount="indefinite"></animateTransform></g><g><rect x="20" y="76" width="76" height="16" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1"></rect><path d="M26 84 H68" stroke="rgba(27,26,21,.55)" stroke-width="1.2"></path><animateTransform attributeName="transform" type="translate" values="0 0;0 0;95 0;95 0;190 0;190 0" keyTimes="0;0.12;0.3;0.6;0.78;1" dur="6s" begin="-1.5s" repeatCount="indefinite"></animateTransform></g><g><rect x="20" y="100" width="76" height="16" fill="#e8f551" stroke="#1b1a15" stroke-width="1"></rect><path d="M26 108 H76" stroke="rgba(27,26,21,.55)" stroke-width="1.2"></path><animateTransform attributeName="transform" type="translate" values="0 0;0 0;95 0;95 0;190 0;190 0" keyTimes="0;0.12;0.3;0.6;0.78;1" dur="6s" begin="-3s" repeatCount="indefinite"></animateTransform></g><g><rect x="20" y="124" width="76" height="16" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1"></rect><path d="M26 132 H60" stroke="rgba(27,26,21,.55)" stroke-width="1.2"></path><animateTransform attributeName="transform" type="translate" values="0 0;0 0;95 0;95 0;190 0;190 0" keyTimes="0;0.12;0.3;0.6;0.78;1" dur="6s" begin="-4.5s" repeatCount="indefinite"></animateTransform></g><g><rect x="20" y="148" width="76" height="16" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1"></rect><path d="M26 156 H68" stroke="rgba(27,26,21,.55)" stroke-width="1.2"></path><animateTransform attributeName="transform" type="translate" values="0 0;0 0;95 0;95 0;190 0;190 0" keyTimes="0;0.12;0.3;0.6;0.78;1" dur="6s" begin="-0.75s" repeatCount="indefinite"></animateTransform></g><g><rect x="20" y="172" width="76" height="16" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1"></rect><path d="M26 180 H76" stroke="rgba(27,26,21,.55)" stroke-width="1.2"></path><animateTransform attributeName="transform" type="translate" values="0 0;0 0;95 0;95 0;190 0;190 0" keyTimes="0;0.12;0.3;0.6;0.78;1" dur="6s" begin="-2.25s" repeatCount="indefinite"></animateTransform></g><rect x="330" y="30" width="120" height="24" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><text x="390.0" y="45.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">SUPPORT FLOW</text><path d="M330 42 H300" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><rect x="330" y="70" width="120" height="24" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><text x="390.0" y="85.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">BILLING FLOW</text><path d="M330 82 H300" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><rect x="330" y="110" width="120" height="24" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><text x="390.0" y="125.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">CLAUDE CODE</text><path d="M330 122 H300" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><rect x="330" y="150" width="120" height="24" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><text x="390.0" y="165.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">RESEARCH FLOW</text><path d="M330 162 H300" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><rect x="330" y="220" width="120" height="24" fill="#e8f551" stroke="#1b1a15" stroke-width="1.3"></rect><text x="390.0" y="235.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">YOU</text><rect x="330" y="260" width="120" height="24" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><text x="390.0" y="275.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">TEAMMATE</text><path d="M450 122 C470 122 470 232 450 232" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="3 3"><animate attributeName="stroke-dashoffset" from="0" to="-12" dur="0.8s" repeatCount="indefinite"></animate></path><rect x="452" y="168" width="0" height="0"></rect><text x="436" y="214" text-anchor="end" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">? NEEDS YOU</text><path d="M390 244 V260" stroke="#1b1a15" stroke-width="1" stroke-dasharray="2 3"></path>
</svg></div>
</div>
</section>

<section class="fs-sheet" aria-labelledby="uses-title" style="background: #e7e2d5;">
<div class="fs-rail" aria-hidden="true" style="color: #57544a;">05 — USE CASES</div>
<div class="fs-body" style="display: flex; flex-direction: column; gap: 22px;">
<div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 16px 40px;">
<h2 id="uses-title" class="fs-loud" style="margin: 0; font-family: Archivo, 'Space Grotesk', sans-serif; font-size: 56px; line-height: .9; letter-spacing: -0.048em; font-weight: 900; text-transform: uppercase; max-width: 720px;">What you could <span style="background: #e8f551; padding: 0 .08em; box-decoration-break: clone; -webkit-box-decoration-break: clone;">build first.</span></h2>
</div>
<ol style="margin: 0; padding: 0; list-style: none; border-top: 1px solid #1b1a15;">
<li class="fs-use" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 34px; align-items: baseline; padding: 22px 0; border-bottom: 1px solid rgba(27,26,21,.3);">
<div style="display: flex; gap: 14px; align-items: baseline;"><span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 13px; font-weight: 600; color: #1b1a15;">01</span><span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: #57544a;">Your company</span></div>
<h3 style="margin: 0; font-size: 26px; line-height: 1.1; letter-spacing: -0.03em; font-weight: 700; text-wrap: pretty;"><span class="fs-use-mark">Runs your process, not a vendor's.</span></h3>
<div style="display: flex; flex-direction: column; gap: 8px;"><p style="margin: 0; font-size: 14.5px; line-height: 1.6; color: #3d3a32;">Ops, support and engineering work runs on loops that follow how your company works.</p><span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 10.5px; letter-spacing: .12em; text-transform: uppercase; color: #57544a;">→ ops · support · engineering</span></div>
</li>
<li class="fs-use" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 34px; align-items: baseline; padding: 22px 0; border-bottom: 1px solid rgba(27,26,21,.3);">
<div style="display: flex; gap: 14px; align-items: baseline;"><span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 13px; font-weight: 600; color: #1b1a15;">02</span><span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: #57544a;">Your users</span></div>
<h3 style="margin: 0; font-size: 26px; line-height: 1.1; letter-spacing: -0.03em; font-weight: 700; text-wrap: pretty;"><span class="fs-use-mark">Built for your users, not just your team.</span></h3>
<div style="display: flex; flex-direction: column; gap: 8px;"><p style="margin: 0; font-size: 14.5px; line-height: 1.6; color: #3d3a32;">Put a Claude Code–style agent inside your own product, on any model. Your users get an agent built for their work. The data and the margins stay yours.</p><span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 10.5px; letter-spacing: .12em; text-transform: uppercase; color: #57544a;">→ your product · your users</span></div>
</li>
<li class="fs-use" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 34px; align-items: baseline; padding: 22px 0; border-bottom: 1px solid rgba(27,26,21,.3);">
<div style="display: flex; gap: 14px; align-items: baseline;"><span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 13px; font-weight: 600; color: #1b1a15;">03</span><span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: #57544a;">Engineering teams</span></div>
<h3 style="margin: 0; font-size: 26px; line-height: 1.1; letter-spacing: -0.03em; font-weight: 700; text-wrap: pretty;"><span class="fs-use-mark">One board over every coding agent.</span></h3>
<div style="display: flex; flex-direction: column; gap: 8px;"><p style="margin: 0; font-size: 14.5px; line-height: 1.6; color: #3d3a32;">Route work across Claude Code, Codex and Cursor from one board, with checks before anything lands and budgets that hold.</p><span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 10.5px; letter-spacing: .12em; text-transform: uppercase; color: #57544a;">→ claude code · codex · cursor</span></div>
</li>
</ol>
</div>
</section>

<section class="fs-sheet" aria-labelledby="custom-title">
<div class="fs-rail" aria-hidden="true">06 — CUSTOMIZE</div>
<div class="fs-body" style="display: flex; flex-direction: column; gap: 22px;">
<div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px 24px; border-bottom: 1px solid #1b1a15; padding-bottom: 12px;">
<h2 id="custom-title" style="margin: 0; font-size: 30px; line-height: 1.1; letter-spacing: -0.03em; font-weight: 700;">It runs out of the box. Change it when you need to.</h2>
<span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: #57544a;">Flows · blocks</span>
</div>
<p style="margin: 0; font-size: 14.5px; line-height: 1.6; color: #3d3a32; max-width: 660px;">Most of the time you won't touch the backend. When your product needs something different, configure a ready-made block, write a custom flow, or turn any flow into a worker. Nothing is a fixed slot. And because it's all built on the same foundation, you can run it as its own app or add it to a web app you already have.</p>
<div><a class="fs-btn fs-btn-line" href="/docs/start/what-flow-state-is">See how flows work →</a></div>
</div>
</section>

<section class="fs-sheet" aria-labelledby="caps-title" style="background: #e7e2d5;">
<div class="fs-rail" aria-hidden="true" style="color: #57544a;">07 — UNDERNEATH</div>
<div class="fs-body" style="display: flex; flex-direction: column; gap: 22px;">
<div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px 24px; border-bottom: 1px solid #1b1a15; padding-bottom: 12px;">
<h2 id="caps-title" style="margin: 0; font-size: 30px; line-height: 1.1; letter-spacing: -0.03em; font-weight: 700;">Underneath, a foundation you build on.</h2>
<span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: #57544a;">SDK · runtime · client</span>
</div>
<p style="margin: 0; font-size: 14.5px; line-height: 1.6; color: #3d3a32; max-width: 660px;">Everything above runs on one foundation: an SDK of blocks, state and a web runtime that you own. It is multi-user by design, so the same code serves one person or many. Use it to build your own app, or add it to a web app you already have. Most new features are configuration, not plumbing.</p>
<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px;">
<article style="background: #1b1a15; color: #f4f1e4; padding: 18px; display: flex; flex-direction: column; gap: 8px;">
<span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: #e8f551;">Build your own app</span>
<h3 style="margin: 0; font-size: 18px; letter-spacing: -0.02em; font-weight: 700;">Start from a starter, or from nothing.</h3>
<p style="margin: 0; font-size: 13.5px; line-height: 1.6; opacity: .85;">Define flows on the backend, then build the front end with typed React hooks and components. The foundation handles state, streaming and runs.</p>
</article>
<article style="background: #1b1a15; color: #f4f1e4; padding: 18px; display: flex; flex-direction: column; gap: 8px;">
<span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: #e8f551;">Add to an existing web app</span>
<h3 style="margin: 0; font-size: 18px; letter-spacing: -0.02em; font-weight: 700;">Mount it in the app you have.</h3>
<p style="margin: 0; font-size: 13.5px; line-height: 1.6; opacity: .85;">Drop the runtime into Next.js or a Node server, point it at your own stores, and call it from your existing front end. No rewrite.</p>
</article>
</div>
<div class="fs-features" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px;"><article style="background: #f8f6f0; border: 1px solid rgba(27,26,21,.25); padding: 16px; display: flex; flex-direction: column; gap: 10px;">
<svg viewBox="0 0 160 64" aria-hidden="true" style="display: block; width: 100%; max-width: 200px; height: auto;"><rect x="4" y="22" width="36" height="20" fill="none" stroke="#1b1a15" stroke-width="1.4"></rect><path d="M40 32 H58" stroke="#1b1a15" stroke-width="1.2"></path><rect x="58" y="22" width="36" height="20" fill="rgba(27,26,21,.09)" stroke="#1b1a15" stroke-width="1.4"></rect><path d="M94 32 H112" stroke="#1b1a15" stroke-width="1.2"></path><rect x="112" y="22" width="36" height="20" fill="none" stroke="#1b1a15" stroke-width="1.2" stroke-dasharray="5 4"></rect></svg>
<h3 style="margin: 0; font-size: 17px; letter-spacing: -0.02em; font-weight: 700;">Blocks</h3>
<p style="margin: 0; font-size: 13.5px; line-height: 1.6; color: #3d3a32;">Five kinds of building block, from model calls to plain code, checks and routing. Compose them into any flow.</p>
</article><article style="background: #f8f6f0; border: 1px solid rgba(27,26,21,.25); padding: 16px; display: flex; flex-direction: column; gap: 10px;">
<svg viewBox="0 0 160 64" aria-hidden="true" style="display: block; width: 100%; max-width: 200px; height: auto;"><rect x="10" y="8" width="60" height="48" fill="none" stroke="#1b1a15" stroke-width="1.4"></rect><path d="M10 24 H70 M10 40 H70" stroke="rgba(27,26,21,.35)"></path><rect x="90" y="8" width="60" height="48" fill="none" stroke="#1b1a15" stroke-width="1.4"></rect><path d="M98 20 H140 M98 30 H132 M98 40 H138" stroke="rgba(27,26,21,.35)"></path><path d="M70 32 H90" stroke="#1b1a15" stroke-width="1.2" stroke-dasharray="3 3"></path></svg>
<h3 style="margin: 0; font-size: 17px; letter-spacing: -0.02em; font-weight: 700;">State and resources</h3>
<p style="margin: 0; font-size: 13.5px; line-height: 1.6; color: #3d3a32;">An ORM for agents: typed state and documents, scoped to a session, user or org, on the store you choose.</p>
</article><article style="background: #f8f6f0; border: 1px solid rgba(27,26,21,.25); padding: 16px; display: flex; flex-direction: column; gap: 10px;">
<svg viewBox="0 0 160 64" aria-hidden="true" style="display: block; width: 100%; max-width: 200px; height: auto;"><rect x="6" y="6" width="46" height="52" fill="none" stroke="rgba(27,26,21,.35)"></rect><rect x="11" y="12" width="36" height="10" fill="#f8f6f0" stroke="#1b1a15"></rect><rect x="11" y="26" width="36" height="10" fill="#f8f6f0" stroke="#1b1a15"></rect><rect x="11" y="40" width="36" height="10" fill="#f8f6f0" stroke="#1b1a15"></rect><rect x="58" y="6" width="46" height="52" fill="none" stroke="rgba(27,26,21,.35)"></rect><rect x="63" y="12" width="36" height="10" fill="#f8f6f0" stroke="#1b1a15"></rect><rect x="63" y="26" width="36" height="10" fill="#f8f6f0" stroke="#1b1a15"></rect><rect x="110" y="6" width="46" height="52" fill="none" stroke="rgba(27,26,21,.35)"></rect><rect x="115" y="12" width="36" height="10" fill="#f8f6f0" stroke="#1b1a15"></rect></svg>
<h3 style="margin: 0; font-size: 17px; letter-spacing: -0.02em; font-weight: 700;">Task boards</h3>
<p style="margin: 0; font-size: 13.5px; line-height: 1.6; color: #3d3a32;">Tasks and sub-tasks that people and workers share, with status everyone can see.</p>
</article><article style="background: #f8f6f0; border: 1px solid rgba(27,26,21,.25); padding: 16px; display: flex; flex-direction: column; gap: 10px;">
<svg viewBox="0 0 160 64" aria-hidden="true" style="display: block; width: 100%; max-width: 200px; height: auto;"><rect x="4" y="18" width="34" height="28" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><rect x="43" y="18" width="34" height="28" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><rect x="82" y="18" width="34" height="28" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><rect x="121" y="18" width="34" height="28" fill="none" stroke="#1b1a15" stroke-width="1.3" stroke-dasharray="4 3"></rect><path d="M80 4 V18" stroke="#1b1a15"></path><path d="M21 12 H138" stroke="#1b1a15"></path><path d="M21 12 V18 M60 12 V18 M99 12 V18 M138 12 V18" stroke="#1b1a15"></path></svg>
<h3 style="margin: 0; font-size: 17px; letter-spacing: -0.02em; font-weight: 700;">Workers</h3>
<p style="margin: 0; font-size: 13.5px; line-height: 1.6; color: #3d3a32;">A worker is any flow you can assign work to: an agent, a coding harness like Claude Code, Codex or Cursor, or a workflow of your own.</p>
</article><article style="background: #f8f6f0; border: 1px solid rgba(27,26,21,.25); padding: 16px; display: flex; flex-direction: column; gap: 10px;">
<svg viewBox="0 0 160 64" aria-hidden="true" style="display: block; width: 100%; max-width: 200px; height: auto;"><rect x="6" y="20" width="40" height="24" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><rect x="60" y="20" width="40" height="24" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect><rect x="114" y="20" width="40" height="24" fill="#e8f551" stroke="#1b1a15" stroke-width="1.3"></rect><path d="M46 28 H60 M60 36 H46" stroke="#1b1a15" stroke-width="1.1"></path><path d="M100 32 H114" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="3 3"></path></svg>
<h3 style="margin: 0; font-size: 17px; letter-spacing: -0.02em; font-weight: 700;">Worker messaging</h3>
<p style="margin: 0; font-size: 13.5px; line-height: 1.6; color: #3d3a32;">Workers pass work along, ask each other questions, and ask a person when they need one.</p>
</article><article style="background: #f8f6f0; border: 1px solid rgba(27,26,21,.25); padding: 16px; display: flex; flex-direction: column; gap: 10px;">
<svg viewBox="0 0 160 64" aria-hidden="true" style="display: block; width: 100%; max-width: 200px; height: auto;"><path d="M6 32 H64" stroke="#1b1a15" stroke-width="1.6"></path><path d="M64 32 H92" stroke="rgba(27,26,21,.35)" stroke-width="1" stroke-dasharray="2 4"></path><path d="M92 32 H154" stroke="#1b1a15" stroke-width="1.6"></path><rect x="60" y="26" width="8" height="12" fill="#f8f6f0" stroke="#1b1a15"></rect><rect x="88" y="26" width="8" height="12" fill="#f8f6f0" stroke="#1b1a15"></rect><text x="56" y="56" font-family="IBM Plex Mono, monospace" font-size="8" fill="#57544a">restart · resume</text></svg>
<h3 style="margin: 0; font-size: 17px; letter-spacing: -0.02em; font-weight: 700;">Durable runs</h3>
<p style="margin: 0; font-size: 13.5px; line-height: 1.6; color: #3d3a32;">Long work survives restarts and resumes where it stopped.</p>
</article><article style="background: #f8f6f0; border: 1px solid rgba(27,26,21,.25); padding: 16px; display: flex; flex-direction: column; gap: 10px;">
<svg viewBox="0 0 160 64" aria-hidden="true" style="display: block; width: 100%; max-width: 200px; height: auto;"><rect x="4" y="22" width="34" height="20" fill="none" stroke="#1b1a15" stroke-width="1.4"></rect><path d="M38 32 C70 32 70 10 100 10" fill="none" stroke="#1b1a15" stroke-width="1.1"></path><rect x="100" y="3" width="52" height="14" fill="#f8f6f0" stroke="#1b1a15"></rect><path d="M38 32 C70 32 70 32 100 32" fill="none" stroke="#1b1a15" stroke-width="1.1"></path><rect x="100" y="25" width="52" height="14" fill="#f8f6f0" stroke="#1b1a15"></rect><path d="M38 32 C70 32 70 54 100 54" fill="none" stroke="#1b1a15" stroke-width="1.1"></path><rect x="100" y="47" width="52" height="14" fill="#f8f6f0" stroke="#1b1a15"></rect></svg>
<h3 style="margin: 0; font-size: 17px; letter-spacing: -0.02em; font-weight: 700;">Routing and budgets</h3>
<p style="margin: 0; font-size: 13.5px; line-height: 1.6; color: #3d3a32;">Send each task to the right model or agent, within the budgets and CPU you set.</p>
</article><article style="background: #f8f6f0; border: 1px solid rgba(27,26,21,.25); padding: 16px; display: flex; flex-direction: column; gap: 10px;">
<svg viewBox="0 0 160 64" aria-hidden="true" style="display: block; width: 100%; max-width: 200px; height: auto;"><rect x="20" y="6" width="120" height="52" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.4"></rect><path d="M20 16 H140" stroke="#1b1a15"></path><rect x="28" y="24" width="30" height="26" fill="none" stroke="rgba(27,26,21,.35)"></rect><path d="M66 28 H130 M66 38 H120 M66 48 H126" stroke="rgba(27,26,21,.35)"></path></svg>
<h3 style="margin: 0; font-size: 17px; letter-spacing: -0.02em; font-weight: 700;">Client SDK and React</h3>
<p style="margin: 0; font-size: 13.5px; line-height: 1.6; color: #3d3a32;">Typed hooks and components, so the front end is the only part you build.</p>
</article></div>
<div style="display: flex; flex-direction: column; gap: 6px; padding-top: 8px;">
<span style="font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: #57544a;">Also included</span>
<ul class="fs-also" style="margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px 22px;"><li style="display: flex; flex-direction: column; gap: 8px; padding: 14px 0 0; border-top: 1px solid rgba(27,26,21,.3);">
<svg viewBox="0 0 40 26" aria-hidden="true" style="display: block; width: 40px; height: 26px;"><rect x="2" y="2" width="36" height="22" fill="none" stroke="#1b1a15" stroke-width="1.3"></rect><path d="M2 8 H38" stroke="#1b1a15"></path><path d="M6 13 H20 M10 17 H26 M14 21 H30" stroke="#1b1a15" stroke-width="1.1"></path></svg>
<h3 style="margin: 0; font-size: 15px; letter-spacing: -0.02em; font-weight: 700;">DevTools</h3>
<p style="margin: 0; font-size: 13px; line-height: 1.55; color: #3d3a32;">See every run, step, message and state change as it happens.</p>
</li><li style="display: flex; flex-direction: column; gap: 8px; padding: 14px 0 0; border-top: 1px solid rgba(27,26,21,.3);">
<svg viewBox="0 0 40 26" aria-hidden="true" style="display: block; width: 40px; height: 26px;"><rect x="3" y="9" width="9" height="9" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><rect x="15" y="9" width="9" height="9" fill="rgba(27,26,21,.09)" stroke="#1b1a15" stroke-width="1.2"></rect><rect x="27" y="9" width="9" height="9" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><path d="M3 22 H35" stroke="rgba(27,26,21,.35)"></path></svg>
<h3 style="margin: 0; font-size: 15px; letter-spacing: -0.02em; font-weight: 700;">Multi-user</h3>
<p style="margin: 0; font-size: 13px; line-height: 1.55; color: #3d3a32;">Many people on one workforce, each with their own sessions and state.</p>
</li><li style="display: flex; flex-direction: column; gap: 8px; padding: 14px 0 0; border-top: 1px solid rgba(27,26,21,.3);">
<svg viewBox="0 0 40 26" aria-hidden="true" style="display: block; width: 40px; height: 26px;"><rect x="2" y="3" width="15" height="20" fill="none" stroke="#1b1a15" stroke-width="1.3"></rect><rect x="23" y="3" width="15" height="20" fill="none" stroke="#1b1a15" stroke-width="1.3"></rect><path d="M17 13 H23" stroke="#1b1a15" stroke-width="1.2" stroke-dasharray="2 2"></path><path d="M5 9 H14 M26 9 H35" stroke="rgba(27,26,21,.35)"></path></svg>
<h3 style="margin: 0; font-size: 15px; letter-spacing: -0.02em; font-weight: 700;">Scale across servers</h3>
<p style="margin: 0; font-size: 13px; line-height: 1.55; color: #3d3a32;">Run your backend on several hosts and add more servers as load grows.</p>
</li><li style="display: flex; flex-direction: column; gap: 8px; padding: 14px 0 0; border-top: 1px solid rgba(27,26,21,.3);">
<svg viewBox="0 0 40 26" aria-hidden="true" style="display: block; width: 40px; height: 26px;"><rect x="4" y="7" width="18" height="12" fill="none" stroke="#1b1a15" stroke-width="1.3"></rect><path d="M22 10 H30 M22 16 H30" stroke="#1b1a15" stroke-width="1.3"></path><rect x="30" y="6" width="6" height="14" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect></svg>
<h3 style="margin: 0; font-size: 15px; letter-spacing: -0.02em; font-weight: 700;">MCP</h3>
<p style="margin: 0; font-size: 13px; line-height: 1.55; color: #3d3a32;">Give workers tools through MCP servers, yours or the community's.</p>
</li><li style="display: flex; flex-direction: column; gap: 8px; padding: 14px 0 0; border-top: 1px solid rgba(27,26,21,.3);">
<svg viewBox="0 0 40 26" aria-hidden="true" style="display: block; width: 40px; height: 26px;"><circle cx="20" cy="13" r="10" fill="none" stroke="#1b1a15" stroke-width="1.3"></circle><path d="M20 7 V13 H25" stroke="#1b1a15" stroke-width="1.3" fill="none"></path></svg>
<h3 style="margin: 0; font-size: 15px; letter-spacing: -0.02em; font-weight: 700;">Scheduled jobs</h3>
<p style="margin: 0; font-size: 13px; line-height: 1.55; color: #3d3a32;">Work that starts itself, on a schedule.</p>
</li><li style="display: flex; flex-direction: column; gap: 8px; padding: 14px 0 0; border-top: 1px solid rgba(27,26,21,.3);">
<svg viewBox="0 0 40 26" aria-hidden="true" style="display: block; width: 40px; height: 26px;"><path d="M2 13 H20" stroke="#1b1a15" stroke-width="1.3"></path><path d="M15 8 L20 13 L15 18" fill="none" stroke="#1b1a15" stroke-width="1.3"></path><rect x="22" y="4" width="16" height="18" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></rect></svg>
<h3 style="margin: 0; font-size: 15px; letter-spacing: -0.02em; font-weight: 700;">Webhooks</h3>
<p style="margin: 0; font-size: 13px; line-height: 1.55; color: #3d3a32;">Start work from events in the systems you already use.</p>
</li><li style="display: flex; flex-direction: column; gap: 8px; padding: 14px 0 0; border-top: 1px solid rgba(27,26,21,.3);">
<svg viewBox="0 0 40 26" aria-hidden="true" style="display: block; width: 40px; height: 26px;"><path d="M6 2 H26 L32 8 V24 H6 Z" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.3"></path><path d="M26 2 V8 H32" fill="none" stroke="#1b1a15"></path><path d="M11 12 H27 M11 17 H23" stroke="#1b1a15" stroke-width="1.1"></path></svg>
<h3 style="margin: 0; font-size: 15px; letter-spacing: -0.02em; font-weight: 700;">Skills</h3>
<p style="margin: 0; font-size: 13px; line-height: 1.55; color: #3d3a32;">Package know-how as skills any worker can load, and share them across your workforce.</p>
</li><li style="display: flex; flex-direction: column; gap: 8px; padding: 14px 0 0; border-top: 1px solid rgba(27,26,21,.3);">
<svg viewBox="0 0 40 26" aria-hidden="true" style="display: block; width: 40px; height: 26px;"><rect x="8" y="2" width="24" height="6" fill="none" stroke="rgba(27,26,21,.35)" stroke-width="1.2"></rect><rect x="5" y="9" width="30" height="6" fill="none" stroke="#1b1a15" stroke-width="1.2"></rect><rect x="2" y="16" width="36" height="8" fill="rgba(27,26,21,.09)" stroke="#1b1a15" stroke-width="1.3"></rect></svg>
<h3 style="margin: 0; font-size: 15px; letter-spacing: -0.02em; font-weight: 700;">Memory</h3>
<p style="margin: 0; font-size: 13px; line-height: 1.55; color: #3d3a32;">Workers remember what matters across runs, stored in your state, not a vendor's.</p>
</li></ul>
</div>
</div>
</section>

<section class="fs-sheet" aria-labelledby="scale-title">
<div class="fs-rail" aria-hidden="true">08 — SCALE</div>
<div class="fs-body" style="display: flex; flex-wrap: wrap; gap: 32px 48px; align-items: center;">
<div style="flex: 1 1 340px; min-width: 0; display: flex; flex-direction: column; gap: 14px;">

<h2 id="scale-title" style="margin: 0; font-size: 34px; line-height: 1.08; letter-spacing: -0.035em; font-weight: 700; text-wrap: pretty;">Built for the web, from one user to many.</h2>
<p style="margin: 0; font-size: 15px; line-height: 1.6; color: #3d3a32; max-width: 480px;">Flow State is a web service, not a single process on one machine. Every run belongs to a user and streams to their browser as it happens. State is scoped to a session, user or org and lives in your own stores. When load grows, add servers.</p>
</div>
<div style="flex: 1 1 440px; min-width: 0;"><svg viewBox="0 0 470 300" role="img" aria-label="Many users in their browsers connect to a smaller pool of servers you run, each server hosting several users, and the servers read and write one set of stores holding session, user and org state; more users and more servers can be added" style="display: block; width: 100%; height: auto;">
<text x="45" y="30" text-anchor="middle" fill="#57544a" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">PEOPLE</text><text x="235" y="30" text-anchor="middle" fill="#57544a" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">YOUR SERVERS</text><text x="415" y="30" text-anchor="middle" fill="#57544a" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">YOUR STORES</text>
<rect x="170" y="50" width="130" height="190" fill="rgba(27,26,21,.05)" stroke="#1b1a15" stroke-width="1.6"></rect>
<rect x="10" y="50" width="70" height="26" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><text x="45.0" y="66.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">USER 1</text><rect x="10" y="92" width="70" height="26" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><text x="45.0" y="108.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">USER 2</text><rect x="10" y="134" width="70" height="26" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><text x="45.0" y="150.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">USER 3</text><rect x="10" y="176" width="70" height="26" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><text x="45.0" y="192.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">USER 4</text><rect x="10" y="218" width="70" height="26" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2" stroke-dasharray="5 4"></rect><text x="45.0" y="234.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">+ MORE</text><rect x="185" y="70" width="100" height="44" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><text x="235.0" y="95.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">SERVER</text><rect x="185" y="124" width="100" height="44" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2"></rect><text x="235.0" y="149.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">SERVER</text><rect x="185" y="178" width="100" height="44" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.2" stroke-dasharray="5 4"></rect><text x="235.0" y="203.5" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">+ SERVER</text>
<path d="M80 63 C135 63 130 92 185 92" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><path d="M80 105 C135 105 130 92 185 92" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><path d="M80 147 C135 147 130 92 185 92" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><path d="M80 189 C135 189 130 146 185 146" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path><path d="M80 231 C135 231 130 146 185 146" fill="none" stroke="rgba(27,26,21,.45)" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path>
<rect x="365" y="50" width="100" height="190" fill="#f8f6f0" stroke="#1b1a15" stroke-width="1.6"></rect>
<path d="M365 100 H465 M365 150 H465" stroke="rgba(27,26,21,.35)"></path>
<text x="415" y="80" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">SESSION</text><text x="415" y="130" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">USER</text><text x="415" y="180" text-anchor="middle" fill="#1b1a15" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600" letter-spacing=".08em">ORG</text>
<path d="M300 145 H365" fill="none" stroke="#1b1a15" stroke-width="1.1" stroke-dasharray="5 4"><animate attributeName="stroke-dashoffset" from="0" to="-18" dur="0.9s" repeatCount="indefinite"></animate></path>
<text x="235" y="278" text-anchor="middle" fill="#6e6a5e" font-family="IBM Plex Mono, monospace" font-size="9" letter-spacing=".1em">ADD USERS. ADD SERVERS. SAME CODE.</text>
</svg></div>
</div>
</section>

<section class="fs-sheet" aria-labelledby="cta-title" style="background: #e7e2d5;">
<div class="fs-rail" aria-hidden="true" style="color: #57544a;">09 — START</div>
<div class="fs-body" style="display: flex; flex-direction: column; gap: 22px; padding-top: 56px; padding-bottom: 56px;">
<h2 id="cta-title" style="margin: 0; font-size: 46px; line-height: 1.02; letter-spacing: -0.04em; font-weight: 700; max-width: 720px; text-wrap: pretty;">Pick a starter. Make it yours.</h2>
<div style="display: flex; flex-wrap: wrap; gap: 10px;">
<a class="fs-btn fs-btn-ink" href="#starters">Pick a starter →</a>
<a class="fs-btn fs-btn-line" href="/docs/start/run-a-starter">Read the quick start</a>
<a class="fs-btn fs-btn-line" href="https://github.com/fixpoint-labs/flow-state-dev">GitHub ↗</a>
</div>
</div>
</section>

<footer style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px 24px; padding: 18px 28px; border-top: 1px solid #1b1a15; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11px; color: #57544a;">
<nav class="fs-nav" aria-label="Footer" style="display: flex; flex-wrap: wrap; gap: 4px 20px;">
<a href="/docs/start/what-flow-state-is" style="padding: 12px 0;">Docs</a>
<a href="/docs/start/run-a-starter" style="padding: 12px 0;">Quick start</a>
<a href="https://github.com/fixpoint-labs/flow-state-dev" style="padding: 12px 0;">GitHub ↗</a>
</nav>
<span>© 2026 Fixpoint Labs, LLC</span>
</footer>

</div>
</div>
`;
