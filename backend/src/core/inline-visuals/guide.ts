/**
 * What `read_me` answers: the contract between the code Claude writes and the frame the chat draws it in
 * (webview/src/components/InlineVisual/visualDocument.ts). Whatever this text names, the frame has to provide, so the
 * two change together.
 */
export const VISUAL_MODULES = ['diagram', 'mockup', 'interactive', 'data_viz', 'art', 'chart', 'elicitation'] as const;
export type VisualModule = (typeof VISUAL_MODULES)[number];

export const VISUAL_GUIDE_CORE = `# Inline visuals

Your code is drawn inside the chat, as part of your reply. The reader sees it between your paragraphs, so put
explanations in the reply text and only the visual in the code.

## Shape of the code
- Send a fragment: no DOCTYPE, <html>, <head> or <body>. A string starting with <svg is drawn as SVG, anything else
  as HTML.
- The code is drawn while you are still writing it. Put <style> first, then the content top to bottom, then <script>
  last. Scripts run once, after all of the code has arrived.
- Do not paint a background on the outermost element and do not pad it: the chat provides the frame.
- The frame grows to the height of your content. Never use position:fixed or viewport heights, and do not nest a
  scrolling area unless the content is a long list.
- The width is about 360 to 760 px and can change. Use flexible widths, wrapping flex or grid layouts, and a viewBox
  with width="100%" on SVG.

## Colours and type
Use these variables for every colour, so the visual works in light and dark themes. Never hard-code a text colour or
a background.
- Text: --text-primary, --text-secondary, --text-muted, --text-accent, --text-success, --text-warning, --text-danger
- Surfaces: --surface-0 (ground of a mock-up), --surface-1, --surface-2 (cards), --surface-3 (hover)
- Tints: --bg-neutral, --bg-accent, --bg-success, --bg-warning, --bg-danger
- Borders: --border, --border-strong, --border-stronger, --border-accent, --border-success, --border-warning,
  --border-danger
- Filled controls: --fill-accent with --on-accent, --fill-primary with --on-primary
- Fonts and shape: --font-sans, --font-voice (serif), --font-mono, --radius
- Body text is 16px; labels 12 to 14px. Size your own headings (22px at most) with font weight 500.
- Spacing: --pad-sm to --pad-xl, --gap-xs to --gap-xl.
- Plain <button>, <input>, <select> and <textarea> are already styled; <select> fills its row.

## What the code can do
- sendPrompt(text) sends text to the chat as if the reader had typed it. It works only in answer to a click or a key
  press.
- openLink(url) opens an http(s) page. Ordinary links do this by themselves.
- Libraries load from cdnjs.cloudflare.com, cdn.jsdelivr.net, unpkg.com and esm.sh. Nothing else on the network is
  reachable, and there is no storage.
- Icons: <i class="ti ti-check"></i> (Tabler icons).
- Start HTML with a heading that only screen readers get: <h2 class="sr-only">what the visual shows</h2>.
`;

export const VISUAL_GUIDE_SECTIONS: Record<VisualModule, string> = {
  diagram: `## Diagrams (SVG)
- Start with <svg width="100%" viewBox="0 0 680 H" role="img"> and a <title>.
- Text classes: t (14px), ts (12px, quieter), th (14px, heading). Do not set font-family.
- Shapes: class box for a neutral box; class node on a clickable group, with onclick="sendPrompt('...')".
- Lines: class arr for arrows, leader for dashed guides. Define the arrow head as a <marker> and give paths
  fill="none".
- Colour a group or a shape with one of c-purple, c-teal, c-coral, c-pink, c-gray, c-blue, c-green, c-amber, c-red;
  text inside follows the hue. Use few hues and let each one mean something.
- Leave room around labels: a 14px character is about 8px wide, and a full-width character about 14px.
`,
  mockup: `## Mock-ups (HTML)
- Build a screen from plain elements: --surface-0 for the ground, --surface-2 for cards, 1px borders in --border,
  radius --radius (12px for large cards).
- Show states side by side or stacked, each with a short caption.
`,
  interactive: `## Interactive pieces
- Keep state in plain JavaScript variables. Update the screen on input events.
- Show the result the moment the page is drawn; do not wait for a first click.
- Round every number you show.
`,
  data_viz: `## Data
- Choose the form from the question: a bar for comparing, a line for change over time, a stat for one number.
- Label values directly where you can. Start bar axes at zero.
- Get colours from the variables above (read them with getComputedStyle when a library needs a colour string).
`,
  chart: `## Charts
- Load Chart.js from cdnjs.cloudflare.com and draw on a <canvas> inside a wrapper with an explicit height and
  position:relative, with options.responsive=true and maintainAspectRatio=false.
- Put the script after the canvas, and read colours from the CSS variables.
`,
  art: `## Illustrations
- SVG with a viewBox. Keep it readable on both a light and a dark ground.
`,
  elicitation: `## Question forms
Use a form only to ask for what you cannot work out yourself, and ask each thing as a question. Write markup with the
classes below and no <script> or onclick: the chat styles it, wires the choices and sends the answers.

<form class="elicit">
  <div class="elicit-header"><svg>a 20px icon</svg><span>Trip details</span></div>
  <div class="elicit-body">
    <div class="elicit-group">
      <label class="elicit-question">Who is going?</label>
      <div class="elicit-pills" data-name="travellers" data-multi="false">
        <button type="button" class="elicit-pill" data-value="Solo">Solo</button>
        <button type="button" class="elicit-pill" data-value="Other" data-other>Other</button>
      </div>
      <input type="text" class="elicit-other" data-for="travellers" placeholder="Tell me more" hidden>
    </div>
  </div>
  <div class="elicit-footer">
    <button type="button" class="elicit-skip">Skip</button>
    <button type="button" class="elicit-submit">Continue</button>
  </div>
</form>

- data-multi="true" allows several choices. A pill may be reshaped into a card or a tile with inline style, but give
  it no inline background or border, which would hide that it is chosen. data-accent="warning|danger|success" only
  where the colour means something.
- Free text: <textarea class="elicit-textarea" data-name="notes">. Dates: <input type="date" class="elicit-date"
  data-name="start">. Amounts: <input type="range" data-name="budget" min max step>.
- Files: <div class="elicit-files" data-name="receipt"><label class="elicit-dropzone"><span>Choose file</span>
  <input type="file" multiple></label></div>. Picked files are attached to the reader's message.
- The answers come as the reader's next message: "Trip details — Travellers: Solo · Notes: ...", labels made from
  data-name. Long texts follow under "--- Full content ---". A skipped form says
  "(Skipped the form — proceed with defaults or ask me in plain text)".
`,
};
