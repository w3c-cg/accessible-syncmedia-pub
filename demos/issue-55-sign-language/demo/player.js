// Video player. sync.vtt has one cue per phrase, whose JSON payload selects the text
// it signs, e.g. {"selector":{"type":"FragmentSelector","value":"intro-p3"}}.
// The player highlights that text while its phrase plays, and handles playing one
// phrase, Previous, Repeat and Next, pausing after each phrase, and speed.
{
  const video = document.getElementById('signing');
  const track = document.getElementById('sync-track');
  const pauseEach = document.getElementById('pause-each');

  let range = null;   // the cue being played on its own, if any
  let cues = [];      // the track's cues, kept once it has loaded (see the end)

  track.track.mode = 'hidden';
  track.track.addEventListener('cuechange', update);
  // Not every browser fires cuechange when a seek lands in the middle of a cue.
  video.addEventListener('seeked', update);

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

  // Bring an element into view, unless it's all in view already. The space for it is
  // the window less the page's scroll padding (on small screens, the pinned video).
  function reveal(el) {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(document.documentElement);
    const top = parseFloat(style.scrollPaddingTop) || 0;
    const bottom = innerHeight - (parseFloat(style.scrollPaddingBottom) || 0);
    if (box.top >= top && box.bottom <= bottom) return;
    el.scrollIntoView({ block: box.height > bottom - top ? 'start' : 'center', behavior: 'smooth' });
  }

  // Highlight what's being signed. Between clips, nothing is.
  let shown = [];
  let current = null;   // the cue highlighted, if any
  function update() {
    if (video.ended) return;
    const t = video.currentTime;
    const now = cues.filter((cue) => cue.startTime <= t && t < cue.endTime);
    current = now[0] ?? null;
    const elements = now.flatMap(targets);
    mark('is-playing', elements);
    elements.filter((el) => !shown.includes(el)).forEach(reveal);
    shown = elements;
    updateSteps();
  }

  function finished() {
    mark('is-playing', []);
    shown = [];
    current = null;
    updateSteps();
  }

  video.addEventListener('ended', finished);

  // Where to go to play a cue: just inside its start. The phrases follow each other
  // with no gap, and the video's clock can round a jump to the exact start to a hair
  // before it, in the previous phrase, whose end would then stop playback.
  const startOf = (cue) => cue.startTime + 0.01;

  // Stop at the end of a phrase: of a single clip being played, or of every phrase
  // with "Pause after each phrase" on. That's when playback leaves the cue. Its exit
  // event comes within a few milliseconds of its end, a little into the next phrase, so
  // go back to the phrase's last frame: the next sign doesn't show, and the phrase just
  // signed stays highlighted. (A cue's end time isn't part of it, hence the 0.01 s.)
  const BACK = 0.01;
  let resuming = null;   // the cue that playback is leaving as it resumes from its end
  let seeking = false;   // a jump leaves a cue too, but that isn't the end of the phrase
  video.addEventListener('seeking', () => { seeking = true; });
  video.addEventListener('seeked', () => { seeking = false; });
  function stopAtEnd(cue) {
    cue.addEventListener('exit', () => {
      if (seeking) return;
      if (cue === resuming) {
        resuming = null;
        return;
      }
      if (video.paused || (range !== cue && !pauseEach.checked)) return;
      range = null;
      video.pause();
      video.currentTime = cue.endTime - BACK;
    });
  }

  // Playing again from the end of a phrase carries on to the next, rather than
  // stopping again straight away.
  video.addEventListener('play', () => {
    const t = video.currentTime;
    resuming = cues.find((cue) => cue.startTime <= t && t < cue.endTime && cue.endTime - t <= 2 * BACK) ?? null;
  });

  // Moving the timeline outside the clip being played goes back to playing everything.
  video.addEventListener('seeking', () => {
    if (range && (video.currentTime < range.startTime || video.currentTime > range.endTime)) {
      range = null;
    }
  });

  // Play one cue's clip, then stop.
  function playClip(cue) {
    range = cue;
    resuming = null;
    video.currentTime = startOf(cue);
    video.play();
  }

  // Previous and Next: go to the phrase before or after the one
  // highlighted (or, if none is, the nearest one each way from the current time, so
  // before anything has played, Next goes to the first), and play on from there.
  // Each is turned off when there's no phrase that way.
  const previousButton = document.getElementById('previous-phrase');
  const repeatButton = document.getElementById('repeat-phrase');
  const nextButton = document.getElementById('next-phrase');

  function neighbours() {
    const here = cues.indexOf(current);
    if (here >= 0) return { previous: cues[here - 1], next: cues[here + 1] };
    const t = video.currentTime;
    return {
      previous: cues.findLast((cue) => cue.endTime <= t),
      next: cues.find((cue) => cue.startTime >= t),
    };
  }

  function updateSteps() {
    const { previous, next } = neighbours();
    previousButton.disabled = !previous;
    repeatButton.disabled = !(current || previous);
    nextButton.disabled = !next;
  }

  function goTo(cue) {
    if (!cue) return;
    range = null;
    resuming = null;
    video.currentTime = startOf(cue);
    video.play();
  }
  previousButton.addEventListener('click', () => goTo(neighbours().previous));
  nextButton.addEventListener('click', () => goTo(neighbours().next));

  // Repeat: play the phrase highlighted (or, if none is, the last one played) again,
  // then stop.
  repeatButton.addEventListener('click', () => {
    const cue = current ?? neighbours().previous;
    if (cue) playClip(cue);
  });

  // Speed. The cues follow the video's own clock, so the highlighting and stops keep
  // working at any speed. The video's own menu can change it too, so show what it is.
  const speed = document.getElementById('speed');
  const showSpeed = () => { speed.nextElementSibling.textContent = `${video.playbackRate}×`; };
  speed.addEventListener('input', () => { video.playbackRate = Number(speed.value); });
  video.addEventListener('ratechange', () => {
    speed.value = video.playbackRate;
    showSpeed();
  });
  video.playbackRate = Number(speed.value);
  showSpeed();
  video.addEventListener('seeked', updateSteps);

  // Click a part of the text to see it signed. Clicks on links and controls, and drags
  // that select text, are left alone. The innermost part clicked wins.
  document.addEventListener('click', (event) => {
    if (event.target.closest('a, button, input, summary, video') || !getSelection().isCollapsed) return;
    for (let el = event.target; el; el = el.parentElement) {
      const cue = cues.find((c) => targets(c).includes(el));
      if (cue) return playClip(cue);
    }
  });

  // From the keyboard, or a screen reader, each part is focusable and says how to play
  // it: Enter or Space plays it, like a click.
  const HOW_TO_PLAY = 'Press Enter to see this signed';
  function makePlayable(cue) {
    for (const el of targets(cue)) {
      el.tabIndex = 0;
      el.classList.add('playable');
      el.setAttribute('aria-description', HOW_TO_PLAY);
      el.addEventListener('keydown', (event) => {
        if (event.target !== el || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        playClip(cue);
      });
    }
  }

  // Without the video, there's nothing to play.
  video.addEventListener('error', () => {
    previousButton.disabled = repeatButton.disabled = nextButton.disabled = true;
    for (const el of cues.flatMap(targets)) {
      el.removeAttribute('tabindex');
      el.removeAttribute('aria-description');
      el.classList.remove('playable');
    }
  });

  // Start: keep the cues and set them up once the track has loaded. This is last,
  // after everything it uses is defined, because the track can have loaded already
  // (Firefox sometimes has by now), and then it runs straight away.
  const whenLoaded = (el, fn) =>
    el.readyState === HTMLTrackElement.LOADED ? fn() : el.addEventListener('load', fn);
  whenLoaded(track, () => {
    cues = [...track.track.cues];
    cues.forEach((cue) => { stopAtEnd(cue); makePlayable(cue); });
    updateSteps();
  });
}
