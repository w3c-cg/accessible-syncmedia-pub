// View toggle and audio player for index.xhtml.

// --- View toggle ------------------------------------------------------------
// The CSS picks page view or panel view by screen width. The button overrides
// that by setting data-view on <body>. (A page with only one view has no button.)
const toggle = document.getElementById('toggle');
if (toggle) {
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
// The audio has three metadata tracks. Each cue's text is JSON whose "selector" is
// one selector, or an array of them, for everything to highlight while it plays:
//   panels:       one cue per panel, e.g. its region on the comic and its list item;
//   descriptions: one cue per description, its text;
//   dialog:       one cue per balloon or sound effect: its text, and its shape if the
//                 page has one.
//   {"selector":[{"type":"FragmentSelector","value":"p1"},{"type":"FragmentSelector","value":"p1-d"}]}
// The player highlights what the cues select (is-playing for a panel cue,
// is-speaking for the others)
// The Descriptions checkbox turns the descriptions track off, and playback then
// skips over the times of its cues.
{
  const audio = document.getElementById('narration');
  const descriptionsOption = document.getElementById('read-descriptions');
  const descriptionsOn = descriptionsOption.querySelector('input');
  const tracks = {
    panels: document.getElementById('panels-track'),
    descriptions: document.getElementById('descriptions-track'),
    dialog: document.getElementById('dialog-track'),
  };
  const SKIP_EARLY = 0.6;  // seconds; descriptions follow a 0.8 s pause, so skip inside it

  let range = null;        // { start, end } when playing a single panel
  let current = null;      // the panel cue being highlighted

  for (const el of Object.values(tracks)) el.track.mode = 'hidden';
  tracks.panels.track.addEventListener('cuechange', updatePanel);
  tracks.descriptions.track.addEventListener('cuechange', updatePieces);
  tracks.dialog.track.addEventListener('cuechange', updatePieces);

  // Keep each track's cues once loaded: a track that's turned off has none, but we
  // still need the descriptions' times to skip them.
  const whenLoaded = (el, fn) =>
    el.readyState === HTMLTrackElement.LOADED ? fn() : el.addEventListener('load', fn);
  let panelCues = [];
  let descriptionCues = [];
  whenLoaded(tracks.panels, () => {
    panelCues = [...tracks.panels.track.cues];
    addButtons();
  });
  whenLoaded(tracks.descriptions, () => {
    descriptionCues = [...tracks.descriptions.track.cues];
  });

  // The elements one selector selects: an id (FragmentSelector) or a CSS selector,
  // optionally refined by a CSS selector within it.
  function select({ type, value, refinedBy }) {
    const found = type === 'FragmentSelector'
      ? [document.getElementById(value)].filter(Boolean)
      : [...document.querySelectorAll(value)];
    return refinedBy ? found.flatMap((el) => [...el.querySelectorAll(refinedBy.value)]) : found;
  }

  // The elements a cue selects.
  function targets(cue) {
    if (!cue.targets) cue.targets = [JSON.parse(cue.text).selector].flat().flatMap(select);
    return cue.targets;
  }

  // Put a class on just these elements.
  function mark(className, elements) {
    document.querySelectorAll('.' + className).forEach((e) => e.classList.remove(className));
    elements.forEach((e) => e.classList.add(className));
  }

  function showPanel(cue) {
    if (cue === current) return;
    current = cue;
    const elements = cue ? targets(cue) : [];
    mark('is-playing', elements);
    elements.forEach((el) => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    updateButtons();
  }

  // Between panels, the last panel stays highlighted.
  function updatePanel() {
    const active = tracks.panels.track.activeCues;
    if (!audio.ended && active && active.length) showPanel(active[0]);
  }

  function updatePieces() {
    if (audio.ended) return;
    const active = [tracks.descriptions, tracks.dialog]
      .flatMap((el) => [...(el.track.activeCues || [])]);
    mark('is-speaking', active.flatMap(targets));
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
    updatePieces();
  });

  function finished() {
    showPanel(null);
    mark('is-speaking', []);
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
    if (range && audio.currentTime >= range.end) {   // end of a single panel
      range = null;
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
    if (range && (audio.currentTime < range.start || audio.currentTime > range.end)) {
      range = null;
    }
  });

  // Play one panel cue, then stop.
  function playPanel(cue) {
    const start = skipDescriptions(cue.startTime);
    if (start >= cue.endTime) return;   // only a description, and descriptions are off
    range = { start, end: cue.endTime };
    audio.currentTime = start;
    showPanel(cue);
    audio.play();
  }

  // Click anything a panel cue selects (its region on the comic, or its list item)
  // to play just that panel. Clicks on buttons, and drags that select text, are left alone.
  document.addEventListener('click', (event) => {
    if (event.target.closest('button') || !getSelection().isCollapsed) return;
    const cue = panelCues.find((c) => targets(c).some((el) => el.contains(event.target)));
    if (cue) playPanel(cue);
  });

  // Each panel's button is ▶ (play) or, while that panel is playing, ⏸ (pause).
  // Play on the panel you paused in resumes; on any other panel it starts that one.
  // Panels are numbered by their order in the panels track.
  function updateButtons() {
    document.querySelectorAll('.play-panel').forEach((button) => {
      const playing = button.cue === current && !audio.paused;
      button.textContent = playing ? '⏸︎' : '▶︎';   // ⏸ or ▶, as text not emoji
      button.setAttribute('aria-label', `${playing ? 'Pause' : 'Play'} panel ${panelCues.indexOf(button.cue) + 1}`);
    });
  }
  ['play', 'pause', 'ended'].forEach((e) => audio.addEventListener(e, updateButtons));

  // The button goes in the panel's text: the cue's target in the figcaption.
  function addButtons() {
    for (const cue of panelCues) {
      const item = targets(cue).find((el) => el.closest('figcaption'));
      if (!item) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'play-panel';
      button.cue = cue;
      button.addEventListener('click', () => {
        if (cue !== current) playPanel(cue);
        else if (audio.paused) audio.play();
        else audio.pause();
      });
      item.insertBefore(button, item.querySelector('.crop'));
    }
    updateButtons();
  }

  // Show the Descriptions checkbox, unless the audio can't load.
  descriptionsOption.hidden = false;
  audio.addEventListener('error', () => {
    descriptionsOption.hidden = true;
    document.querySelectorAll('.play-panel').forEach((b) => b.remove());
  });
}
