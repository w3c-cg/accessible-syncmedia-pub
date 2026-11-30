// Audio player for index.xhtml. (The views are CSS only: style.css and roll.css.)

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
// The Descriptions checkbox turns the descriptions off: they're no longer
// highlighted, and playback skips each one as its cue starts.
// Timing comes from the cues' own events (enter, exit, cuechange)
// which browsers fire only every quarter of a second or so.
{
  const audio = document.getElementById('narration');
  const descriptionsOption = document.getElementById('read-descriptions');
  const descriptionsOn = descriptionsOption.querySelector('input');
  const tracks = {
    panels: document.getElementById('panels-track'),
    descriptions: document.getElementById('descriptions-track'),
    dialog: document.getElementById('dialog-track'),
  };
  let range = null;        // the panel cue being played on its own, if any
  let current = null;      // the panel cue being highlighted

  // The highlights follow the cues at the current time: updated when the tracks'
  // cues change, and after every seek, since not every browser fires cuechange
  // when a seek lands in the middle of a cue.
  for (const el of Object.values(tracks)) {
    el.track.mode = 'hidden';
    el.track.addEventListener('cuechange', update);
  }
  audio.addEventListener('seeked', update);

  // Each track's cues, kept once it has loaded (see the end).
  let panelCues = [];
  let descriptionCues = [];
  let dialogCues = [];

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

  // Bring an element into view, unless it's all in view already: centred, or from
  // its top if it's too tall to fit. The space above the playback toolbar is the
  // window less the page's scroll-padding-bottom.
  function reveal(el, behavior = 'smooth') {
    const box = el.getBoundingClientRect();
    const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
    const room = innerHeight - padding;
    if (box.top >= 0 && box.bottom <= room) return;
    el.scrollIntoView({ block: box.height > room ? 'start' : 'center', behavior });
  }

  function showPanel(cue) {
    if (cue === current) return;
    current = cue;
    const elements = cue ? targets(cue) : [];
    mark('is-playing', elements);
    elements.forEach(reveal);
  }

  // The cues that cover the current time.
  const now = (cues) => cues.filter(
    (cue) => cue.startTime <= audio.currentTime && audio.currentTime < cue.endTime);

  // Switching views (the checkbox, or the window crossing roll.css's 48em
  // breakpoint) moves everything, so keep the place: jump to the panel being
  // played, or to the top of the comic if none is.
  function viewChanged() {
    if (current) targets(current).forEach((el) => reveal(el, 'instant'));
    else document.getElementById('spread').scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  document.getElementById('other-view').addEventListener('change', viewChanged);
  matchMedia('(min-width: 48em)').addEventListener('change', viewChanged);

  // Highlight the panel and the piece being spoken. Between panels, the last panel
  // stays highlighted.
  function update() {
    if (audio.ended) return;
    const [panel] = now(panelCues);
    if (panel) showPanel(panel);
    const pieces = now([...(descriptionsOn.checked ? descriptionCues : []), ...dialogCues]);
    mark('is-speaking', pieces.flatMap(targets));
  }

  // The time to play from instead of t, if t is in a description that's turned off.
  function skipDescriptions(t) {
    if (descriptionsOn.checked) return t;
    const description = descriptionCues.find((cue) => cue.startTime <= t && t < cue.endTime);
    return description ? description.endTime : t;
  }

  descriptionsOn.addEventListener('change', update);

  function finished() {
    showPanel(null);
    mark('is-speaking', []);
  }

  // Skip a description that's turned off: as playback starts (from any control) in
  // the middle of one, and as each one's cue starts during playback.
  audio.addEventListener('play', () => {
    const t = skipDescriptions(audio.currentTime);
    if (t !== audio.currentTime) audio.currentTime = t;
  });
  function skipWhenOff(cue) {
    cue.addEventListener('enter', () => {
      if (!descriptionsOn.checked && !audio.paused) audio.currentTime = cue.endTime;
    });
  }

  // Stop at the end of a panel played on its own: when playback leaves its cue. The
  // cue's exit event comes a few milliseconds into the next panel, so go back to just
  // inside this one, which stays highlighted. (A cue's end time isn't part of it.)
  function stopAtEnd(cue) {
    cue.addEventListener('exit', () => {
      if (range !== cue) return;
      range = null;
      audio.pause();
      audio.currentTime = cue.endTime - 0.01;
    });
  }
  audio.addEventListener('ended', finished);

  // Moving the timeline outside the panel being played goes back to playing
  // everything.
  audio.addEventListener('seeking', () => {
    if (range && (audio.currentTime < range.startTime || audio.currentTime > range.endTime)) {
      range = null;
    }
  });

  // Play one panel cue, then stop.
  function playPanel(cue) {
    const start = skipDescriptions(cue.startTime);
    if (start >= cue.endTime) return;   // only a description, and descriptions are off
    range = cue;
    audio.currentTime = start;
    showPanel(cue);
    audio.play();
  }

  // Click anything a panel cue selects (its group in the SVG) to play just that
  // panel. Clicks on controls, and drags that select text, are left alone.
  document.addEventListener('click', (event) => {
    if (event.target.closest('button, input, label, audio') || !getSelection().isCollapsed) return;
    const cue = panelCues.find((c) => targets(c).some((el) => el.contains(event.target)));
    if (cue) playPanel(cue);
  });

  // From the keyboard, or a screen reader, each panel is focusable and says how to
  // play it: Enter or Space plays it, like a click.
  const HOW_TO_PLAY = 'Press Enter to play this panel';
  function makePlayable(cue) {
    for (const el of targets(cue)) {
      el.tabIndex = 0;
      el.setAttribute('aria-description', HOW_TO_PLAY);
      el.addEventListener('keydown', (event) => {
        if (event.target !== el || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        playPanel(cue);
      });
    }
  }

  // Show the Descriptions checkbox, unless the audio can't load.
  descriptionsOption.hidden = false;
  audio.addEventListener('error', () => {
    descriptionsOption.hidden = true;
    for (const el of panelCues.flatMap(targets)) {
      el.removeAttribute('tabindex');
      el.removeAttribute('aria-description');
    }
  });

  // Start: keep each track's cues and set them up once it has loaded. This is last,
  // after everything it uses is defined, because a track can have loaded already
  // (Firefox sometimes has by now), and then it runs straight away.
  const whenLoaded = (el, fn) =>
    el.readyState === HTMLTrackElement.LOADED ? fn() : el.addEventListener('load', fn);
  whenLoaded(tracks.panels, () => {
    panelCues = [...tracks.panels.track.cues];
    panelCues.forEach((cue) => { stopAtEnd(cue); makePlayable(cue); });
  });
  whenLoaded(tracks.descriptions, () => {
    descriptionCues = [...tracks.descriptions.track.cues];
    descriptionCues.forEach(skipWhenOff);
  });
  whenLoaded(tracks.dialog, () => {
    dialogCues = [...tracks.dialog.track.cues];
  });
}
