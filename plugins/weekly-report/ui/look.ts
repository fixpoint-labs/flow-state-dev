/** How a report's body looks, on the page and in the file kept in Artifacts, so it is here as text. Colours are Workstation's variables; the file brings its own. */
export const LOOK = `.wk-doc h3 {
  margin-bottom: var(--s2);
  font-size: 15px;
  font-weight: 600;
}
.wk-doc h4 {
  margin: 0 0 var(--s1);
  font-size: 13px;
  font-weight: 600;
}
.wk-doc ul {
  display: flex;
  flex-direction: column;
  gap: var(--s2);
  margin: 0;
  padding: 0 0 0 18px;
  list-style: disc;
}
.wk-doc li {
  max-width: 68ch;
  font-size: 15px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.wk-doc li::marker {
  color: var(--ink4);
}
.wk-doc section > p + ul {
  margin-top: var(--s2);
}
.wk-refs {
  word-spacing: 0.2em;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--ink3);
}
.wk-refs a {
  border-radius: 2px;
  color: inherit;
  text-decoration: underline;
  text-decoration-color: var(--line3);
  text-underline-offset: 2px;
}
.wk-refs a:hover {
  color: var(--ink);
  text-decoration-color: currentColor;
}
.wk-doc li.wk-meta {
  font-size: 12.5px;
  list-style: none;
}

/* What no line speaks of */
.wk-rest {
  display: flex;
  flex-direction: column;
  gap: var(--s4);
}
details.wk-rest {
  display: block;
  padding-top: var(--s3);
  border-top: 1px solid var(--line);
}
.wk-doc details.wk-rest + details.wk-rest {
  margin-top: calc(-1 * var(--s3));
}
.wk-rest summary {
  border-radius: var(--radius-sm);
  font-size: 13.5px;
  color: var(--ink2);
  cursor: pointer;
}
.wk-rest summary small {
  margin-left: var(--s1);
}
.wk-rest summary:hover {
  color: var(--ink);
}
.wk-rest[open] > :not(summary) {
  margin-top: var(--s4);
}
.wk-doc .wk-titles {
  gap: var(--s1);
}
.wk-doc .wk-titles li {
  font-size: 13.5px;
  color: var(--ink2);
}

/* The figures. Colour is never alone: the key names each, and every square says which pull request it is. */
.wk-root {
  --wk-new: #257de0;
  --wk-fixed: #f47230;
  --wk-other: #00b894;
  --wk-behind: #b9b4a6;
}
:root[data-theme="night"] .wk-root {
  --wk-new: #338ced;
  --wk-fixed: #e76624;
  --wk-other: #00a888;
  --wk-behind: #5d594e;
}
[data-tone="new"] { background: var(--wk-new); }
[data-tone="fixed"] { background: var(--wk-fixed); }
[data-tone="other"] { background: var(--wk-other); }
[data-tone="behind"] { background: var(--wk-behind); }
.wk-sq {
  display: inline-block;
  flex: none;
  width: var(--size, 9px);
  height: var(--size, 9px);
  border-radius: 2px;
  transition: opacity 0.12s;
}
.wk-doc code {
  padding: 0.1em 0.35em;
  border-radius: 4px;
  background: var(--wash2);
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.88em;
}
.wk-figure {
  container-type: inline-size;
  margin: 0;
  padding-bottom: var(--s4);
  border-bottom: 1px solid var(--line);
}
.wk-key {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  margin-bottom: var(--s4);
  font-size: 13px;
  color: var(--ink2);
}
.wk-key > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.wk-figure b {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.wk-pair {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: end;
  gap: var(--s4) 40px;
}
.wk-days {
  display: flex;
  align-items: end;
  gap: 10px;
}
.wk-day > span {
  display: block;
  margin-top: 6px;
  padding-top: 4px;
  border-top: 1px solid var(--line2);
  font-size: 12px;
  color: var(--ink3);
  white-space: nowrap;
}
.wk-stack {
  display: flex;
  flex-wrap: wrap-reverse;
  gap: 2px;
  width: calc(var(--wide) * (var(--size) + 2px) - 2px);
  min-width: 40px;
}
.wk-doc .wk-areas {
  gap: 7px;
  padding: 0;
  list-style: none;
}
.wk-doc .wk-areas li {
  display: grid;
  grid-template-columns: minmax(0, 104px) minmax(0, 1fr) 2.2em;
  align-items: center;
  gap: 10px;
  max-width: none;
  font-size: 12.5px;
  line-height: 1.3;
  color: var(--ink2);
}
.wk-area {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wk-bars > span {
  display: flex;
  gap: 2px;
  height: 10px;
  min-width: 4px;
}
.wk-bars i {
  flex: 1 1 0;
  min-width: 2px;
}
.wk-bars i:last-child {
  border-radius: 0 3px 3px 0;
}
.wk-figure figcaption {
  overflow: hidden;
  margin-top: var(--s3);
  font-size: 12.5px;
  color: var(--ink3);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wk-doc[data-lit] .wk-stack .wk-sq:not([data-on]) {
  opacity: 0.22;
}
.wk-doc .wk-lines,
.wk-doc .wk-quiet {
  padding: 0;
  list-style: none;
}
.wk-doc .wk-lines {
  gap: 2px;
}
.wk-doc .wk-lines li {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  gap: 10px;
  max-width: 72ch;
  margin: 0 -8px;
  padding: 4px 8px;
  border-radius: 6px;
}
.wk-doc .wk-lines li:hover,
.wk-doc .wk-lines li[data-on] {
  background: var(--wash2);
}
.wk-mark {
  display: flex;
  flex-wrap: wrap;
  align-content: start;
  gap: 2px;
  padding-top: 7px;
}
.wk-mark i {
  width: 9px;
  height: 9px;
  border-radius: 2px;
  background: var(--ink4);
}
.wk-doc .wk-quiet li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 150px;
  align-items: center;
  gap: 4px 20px;
  max-width: none;
}
.wk-wait {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 4.6em;
  align-items: center;
  gap: 8px;
}
.wk-wait i {
  justify-self: end;
  height: 6px;
  border-radius: 3px;
  background: var(--ink4);
}
@container (max-width: 690px) {
  .wk-pair {
    grid-template-columns: minmax(0, 1fr);
  }
  .wk-days {
    justify-content: space-between;
    gap: 4px;
  }
  .wk-figure figcaption {
    white-space: normal;
  }
}
@container (max-width: 380px) {
  .wk-day > span b {
    display: block;
  }
  .wk-stack {
    --size: 9px;
    width: 31px;
    min-width: 0;
  }
}
@media (hover: none) {
  .wk-figure figcaption span {
    display: none;
  }
}
@media (max-width: 520px) {
  .wk-doc .wk-quiet li {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (forced-colors: active) {
  [data-tone] {
    forced-color-adjust: none;
  }
}
`;
