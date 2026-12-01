/**
 * Question forms (`<form class="elicit">`), a kind of visual: Claude writes only markup with these classes, and the
 * frame styles it, wires the choices, and sends the answers to the chat as one message. The classes, the attributes
 * and the wording of that message are the contract `read_me` states (the backend's guide), the same one Claude
 * Desktop's own forms are written to, so a form made in either place can be answered here.
 *
 * Where the host opens the file window itself (`hostPicks`), a file field asks it for the files and gets back their
 * names and paths, which stand in for the files from then on.
 */

/** What the chat is told when the person skips a form. */
export const ELICIT_SKIPPED = '(Skipped the form — proceed with defaults or ask me in plain text)';

export const ELICIT_CSS = `
form.elicit{display:block;margin:0;border:0.5px solid var(--border);border-radius:16px;overflow:hidden}
form.elicit [hidden]{display:none}
.elicit-header{display:flex;align-items:center;gap:10px;padding:16px 16px 4px;font-size:14px}
.elicit-header svg{width:20px;height:20px;flex:none;color:var(--text-secondary)}
.elicit-body{display:block}
.elicit-body>*{margin:12px 16px}
.elicit-body>.elicit-group{margin:0;padding:14px 16px}
.elicit-group+.elicit-group{border-top:0.5px solid var(--border)}
.elicit-question{display:block;margin-bottom:10px;font-size:14px}
.elicit-pills{display:flex;flex-wrap:wrap;gap:8px}
button.elicit-pill{height:auto;min-height:44px;padding:8px 14px;line-height:1.4;border-color:var(--border)}
button.elicit-pill:hover{border-color:var(--border-stronger)}
button.elicit-pill[aria-pressed=true]{background:var(--bg-accent);border-color:var(--border-accent);color:var(--text-accent)}
button.elicit-pill[data-accent=warning]{border-color:var(--border-warning);color:var(--text-warning)}
button.elicit-pill[data-accent=danger]{border-color:var(--border-danger);color:var(--text-danger)}
button.elicit-pill[data-accent=success]{border-color:var(--border-success);color:var(--text-success)}
button.elicit-pill[data-accent][aria-pressed=true]{background:var(--bg-accent);border-color:var(--border-accent);color:var(--text-accent)}
.elicit-other{display:block;width:100%;margin-top:8px}
.elicit-textarea{display:block;width:100%;min-height:84px;border-radius:var(--radius);resize:vertical}
.elicit-pills~.elicit-textarea,.elicit-files~.elicit-textarea{margin-top:8px}
input.elicit-date{display:block;height:40px;border-radius:var(--radius);border-color:var(--border-strong)}
.elicit-body input[type=range]{width:100%}
.elicit-dropzone{display:flex;flex-direction:column;align-items:center;gap:6px;padding:16px;border:1px dashed var(--border-strong);border-radius:12px;color:var(--text-secondary);font-size:13px;cursor:pointer}
.elicit-dropzone:hover,.elicit-dropzone:focus-within{border-color:var(--border-stronger)}
.elicit-dropzone svg{width:20px;height:20px}
.elicit-dropzone input[type=file]{position:absolute;width:1px;height:1px;opacity:0}
.elicit-file-names{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.elicit-file-names span{padding:4px 8px;border:0.5px solid var(--border);border-radius:var(--radius);font-size:12px}
.elicit-footer{display:flex;justify-content:space-between;gap:8px;padding:12px 16px;border-top:0.5px solid var(--border)}
button.elicit-skip{border-color:transparent}
button.elicit-submit{margin-inline-start:auto}
button.elicit-submit{background:var(--fill-primary);border-color:var(--fill-primary);color:var(--on-primary)}
button.elicit-submit:hover{background:var(--fill-primary);opacity:0.88}
form.elicit.elicit-submitted .elicit-footer{display:none}
form.elicit.elicit-submitted .elicit-body{opacity:0.6}
form.elicit.elicit-submitted button,form.elicit.elicit-submitted label{cursor:default}
`;

/**
 * The frame's part of a form. Plain old JavaScript, written into the frame after its runtime, whose `post` it uses.
 * The listeners sit on the document, so they work on a form however late it is drawn.
 */
export const ELICIT_RUNTIME = `
(function (post, hostPicks) {
  var SKIPPED = ${JSON.stringify(ELICIT_SKIPPED)};
  var picked = new WeakMap();
  function all(node, selector) { return Array.prototype.slice.call(node.querySelectorAll(selector)); }
  function openForm(node) {
    var form = node && node.closest ? node.closest('form.elicit') : null;
    return form && !form.classList.contains('elicit-submitted') ? form : null;
  }
  function labelOf(name) {
    var words = name.replace(/_text$/, '').replace(/_file$/, ' file').replace(/_other$/, ' (other)').replace(/_/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  function lock(form) {
    form.classList.add('elicit-submitted');
    all(form, 'button,input,textarea,select').forEach(function (node) { node.disabled = true; });
  }
  function answersOf(form) {
    var parts = [];
    var long = [];
    var files = [];
    function add(name, value) {
      if (value) parts.push(labelOf(name) + ': ' + value);
    }
    function text(name, value) {
      value = value.trim();
      if (!value) return;
      if (value.length > 200) {
        add(name, '(' + value.length + ' chars — see below)');
        long.push(labelOf(name) + ':\\n' + value);
        return;
      }
      var line = value.replace(/\\s*\\n\\s*/g, ' / ');
      add(name, line.length > 80 ? '"' + line + '"' : line);
    }
    all(form, '[data-name],.elicit-other[data-for]').forEach(function (node) {
      var name = node.getAttribute('data-name');
      if (node.classList.contains('elicit-pills')) {
        add(name, all(node, '.elicit-pill[aria-pressed=true]').map(function (pill) {
          return pill.getAttribute('data-value') || pill.textContent.trim();
        }).join(', '));
      } else if (node.classList.contains('elicit-files')) {
        var chosen = picked.get(node) || [];
        files = files.concat(chosen);
        add(name, chosen.map(function (file) { return file.name + ' (attached)'; }).join(', '));
      } else if (node.classList.contains('elicit-other')) {
        if (!node.hidden) text(node.getAttribute('data-for') + '_other', node.value);
      } else if (typeof node.value === 'string') {
        text(name, node.value);
      }
    });
    if (!parts.length) return null;
    var heading = form.querySelector('.elicit-header span');
    var title = heading ? heading.textContent.trim() : '';
    var message = (title ? title + ' — ' : '') + parts.join(' · ');
    if (long.length) message += '\\n\\n--- Full content ---\\n' + long.join('\\n\\n');
    return { type: 'answers', text: message, files: files };
  }

  document.addEventListener('submit', function (event) { event.preventDefault(); }, true);
  document.addEventListener('click', function (event) {
    var form = openForm(event.target);
    if (!form) return;
    var pill = event.target.closest('.elicit-pill');
    if (pill) {
      event.preventDefault();
      var group = pill.closest('.elicit-pills');
      if (!group) return;
      var on = pill.getAttribute('aria-pressed') === 'true';
      if (group.getAttribute('data-multi') !== 'true') {
        all(group, '.elicit-pill').forEach(function (other) { other.setAttribute('aria-pressed', 'false'); });
      }
      pill.setAttribute('aria-pressed', on ? 'false' : 'true');
      var name = group.getAttribute('data-name');
      all(form, '.elicit-other[data-for]').forEach(function (input) {
        if (input.getAttribute('data-for') === name) input.hidden = !group.querySelector('.elicit-pill[data-other][aria-pressed=true]');
      });
      return;
    }
    if (event.target.closest('.elicit-skip')) {
      event.preventDefault();
      lock(form);
      post({ type: 'prompt', text: SKIPPED });
    } else if (event.target.closest('.elicit-submit')) {
      event.preventDefault();
      // With nothing answered there is nothing to send; the person can skip instead.
      var answers = answersOf(form);
      if (!answers) return;
      lock(form);
      post(answers);
    }
  });
  function show(group, files) {
    picked.set(group, files);
    var list = group.querySelector('.elicit-file-names');
    if (!list) {
      list = document.createElement('div');
      list.className = 'elicit-file-names';
      group.appendChild(list);
    }
    list.textContent = '';
    files.forEach(function (file) {
      var chip = document.createElement('span');
      chip.textContent = file.name;
      list.appendChild(chip);
    });
  }
  document.addEventListener('change', function (event) {
    var input = event.target;
    if (!input || input.type !== 'file' || !openForm(input)) return;
    var group = input.closest('.elicit-files');
    if (group) show(group, Array.prototype.slice.call(input.files));
  });
  // The browser's own file window is not opened: the click on the field, or on the box around it, asks the host.
  if (hostPicks) document.addEventListener('click', function (event) {
    var input = event.target;
    if (!input || input.type !== 'file') return;
    var group = input.closest('.elicit-files');
    if (!group) return;
    event.preventDefault();
    if (openForm(input)) post({ type: 'pickFiles', field: all(document, '.elicit-files').indexOf(group), multiple: input.multiple });
  }, true);
  // The files the host's window gave for the field at this place among the file fields.
  window.pickedFiles = function (field, files) {
    var group = all(document, '.elicit-files')[field];
    if (group && openForm(group) && files.length) show(group, files);
  };
  // The chat says this form was already answered: a message of the person's own came after it.
  window.lockForms = function () { all(document, 'form.elicit').forEach(lock); };
})
`;
