// View toggle and audio player for index.xhtml.

// --- View toggle ------------------------------------------------------------
// The CSS picks page view or panel view by screen width. The button overrides
// that by setting data-view on <body>.
{
  const toggle = document.getElementById('toggle');
  const wide = matchMedia('(min-width: 48em)');

  const currentView = () => document.body.dataset.view || (wide.matches ? 'page' : 'panels');
  const updateLabel = () => {
    toggle.textContent = currentView() === 'page' ? 'Show panel by panel' : 'Show whole page';
  };

  toggle.addEventListener('click', () => {
    document.body.dataset.view = currentView() === 'page' ? 'panels' : 'page';
    updateLabel();
  });
  wide.addEventListener('change', updateLabel);
  updateLabel();
  toggle.hidden = false;
}

// --- Player -----------------------------------------------------------------
// The audio has two metadata tracks: descriptions and dialog. Each cue's text is
// JSON with a selector for the piece being spoken, e.g.
//   {"selector":{"type":"FragmentSelector","value":"p2-b1-d"}}
// From that element the page gives everything else:
//   - its panel is the list item it's in (li#p2-d), whose region is #p2;
//   - if its id ends in -d, its shape on the comic has the id without -d (#p2-b1),
//     and the panel's crop has a copy marked data-shape="p2-b1".
// The Descriptions checkbox turns the descriptions track off, and playback then
// skips over the times of its cues.
{
  const audio = document.getElementById('narration');
  const descriptionsOption = document.getElementById('read-descriptions');
  const descriptionsOn = descriptionsOption.querySelector('input');
  const tracks = {
    descriptions: document.getElementById('descriptions-track'),
    dialog: document.getElementById('dialog-track'),
  };
  const SKIP_EARLY = 0.6;  // seconds; descriptions follow a 0.8 s pause, so skip inside it

  let panel = null;        // { start, end } when playing a single panel
  let current = null;      // id of the highlighted panel

  for (const el of Object.values(tracks)) {
    el.track.mode = 'hidden';
    el.track.addEventListener('cuechange', update);
  }

  // Keep the description cues once loaded: a track that's turned off has none,
  // but we still need their times to skip them.
  let descriptionCues = [];
  const keepDescriptions = () => {
    const { cues } = tracks.descriptions.track;
    if (cues) descriptionCues = [...cues];
  };
  tracks.descriptions.addEventListener('load', keepDescriptions);
  keepDescriptions();

  // The element a cue points at.
  function target(cue) {
    if (!cue.target) {
      const { value, refinedBy } = JSON.parse(cue.text).selector;
      const el = document.getElementById(value);
      cue.target = refinedBy ? el.querySelector(refinedBy.value) : el;
    }
    return cue.target;
  }

  const panelOf = (el) => el.closest('li[id$="-d"]').id.slice(0, -2);

  // Put a class on just these elements.
  function mark(className, elements) {
    document.querySelectorAll('.' + className).forEach((e) => e.classList.remove(className));
    elements.forEach((e) => e && e.classList.add(className));
  }

  function showPanel(id) {
    if (id === current) return;
    current = id;
    const item = id && document.getElementById(id + '-d');
    mark('is-playing', id ? [document.getElementById(id), item] : []);
    if (item) item.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    updateButtons();
  }

  function showPiece(el) {
    if (!el) return mark('is-speaking', []);
    const shapeId = el.id.endsWith('-d') ? el.id.slice(0, -2) : null;
    const shapes = shapeId
      ? document.querySelectorAll(`#${shapeId}, [data-shape="${shapeId}"]`)
      : [];
    mark('is-speaking', [el, ...shapes]);
  }

  // Highlight the piece being spoken and its panel. Between pieces, the panel
  // stays highlighted.
  function update() {
    if (audio.ended) return;
    const active = Object.values(tracks)
      .map((el) => el.track.activeCues && el.track.activeCues[0])
      .find(Boolean);
    if (active) showPanel(panelOf(target(active)));
    showPiece(active && target(active));
  }

  // The time to play from instead of t, if t is at (or just before) a description
  // that's turned off.
  function skipDescriptions(t) {
    if (descriptionsOn.checked) return t;
    const description = descriptionCues.find(
      (cue) => cue.startTime - SKIP_EARLY <= t && t < cue.endTime);
    return description ? description.endTime : t;
  }

  descriptionsOn.addEventListener('change', () => {
    tracks.descriptions.track.mode = descriptionsOn.checked ? 'hidden' : 'disabled';
    update();
  });

  function finished() {
    showPanel(null);
    showPiece(null);
  }

  // Skip a description that's turned off: checked as playback starts (from any
  // control) and as it goes along.
  function skipIfNeeded() {
    const t = skipDescriptions(audio.currentTime);
    if (t !== audio.currentTime) audio.currentTime = t;
  }
  audio.addEventListener('play', skipIfNeeded);

  audio.addEventListener('timeupdate', () => {
    if (audio.paused) return;
    if (panel && audio.currentTime >= panel.end) {   // end of a single panel
      panel = null;
      audio.pause();
      finished();
      return;
    }
    skipIfNeeded();
  });
  audio.addEventListener('ended', finished);

  // Moving the timeline outside the panel being played goes back to playing
  // everything.
  audio.addEventListener('seeking', () => {
    if (panel && (audio.currentTime < panel.start || audio.currentTime > panel.end)) {
      panel = null;
    }
  });

  // A play button on each panel plays from its first piece to its last.
  function playPanel(id) {
    const pieces = [...descriptionCues, ...tracks.dialog.track.cues]
      .filter((cue) => panelOf(target(cue)) === id)
      .sort((a, b) => a.startTime - b.startTime);
    if (!pieces.length) return;
    const start = skipDescriptions(pieces[0].startTime);
    const end = pieces[pieces.length - 1].endTime;
    if (start >= end) return;   // only a description, and descriptions are off
    panel = { start, end };
    audio.currentTime = start;
    showPanel(id);
    audio.play();
  }

  // Click a panel (its region on the comic, or its list item) to play just that
  // panel. Clicks on the panel's button, and drags that select text, are left alone.
  document.addEventListener('click', (event) => {
    if (event.target.closest('button') || !getSelection().isCollapsed) return;
    const clicked = event.target.closest('.region, .captions li[id$="-d"]');
    if (clicked) playPanel(clicked.id.replace(/-d$/, ''));
  });

  // Each panel's button is ▶ (play) or, while that panel is playing, ⏸ (pause).
  // Play on the panel you paused in resumes; on any other panel it starts that one.
  function updateButtons() {
    document.querySelectorAll('.play-panel').forEach((button) => {
      const id = button.dataset.panel;
      const playing = id === current && !audio.paused;
      button.textContent = playing ? '\u23F8\uFE0E' : '\u25B6\uFE0E';   // ⏸ or ▶, as text not emoji
      button.setAttribute('aria-label', `${playing ? 'Pause' : 'Play'} panel ${id.slice(1)}`);
    });
  }
  ['play', 'pause', 'ended'].forEach((e) => audio.addEventListener(e, updateButtons));

  document.querySelectorAll('.captions li[id$="-d"]').forEach((item) => {
    const id = item.id.slice(0, -2);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'play-panel';
    button.dataset.panel = id;
    button.addEventListener('click', () => {
      if (id !== current) playPanel(id);
      else if (audio.paused) audio.play();
      else audio.pause();
    });
    item.insertBefore(button, item.querySelector('.crop'));
  });
  updateButtons();

  // Show the Descriptions checkbox, unless the audio can't load.
  descriptionsOption.hidden = false;
  audio.addEventListener('error', () => {
    descriptionsOption.hidden = true;
    document.querySelectorAll('.play-panel').forEach((b) => b.remove());
  });
}
