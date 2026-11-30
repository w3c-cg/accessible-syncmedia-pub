# Demos

Working demos of individual technical requirements. Each one's served files are in its `demo/` folder.

## Issue 55: synchronize sign language video content with text

A short text with a sign language video that stays in view as the page scrolls. The part being signed is highlighted, and selecting a part of the text shows just that part signed. Readers can go phrase by phrase (Previous, Repeat, Next, and an option to pause after each phrase), slow the signing down, change the video's size, brightness and contrast, and save the demo for offline use. The sync is made from an EPUB's media overlay, with a clip per heading, sentence, paragraph or list item.

* [View the demo](https://w3c-cg.github.io/accessible-syncmedia-pub/demos/issue-55-sign-language/demo/index.xhtml)
* [Source](https://github.com/w3c-cg/accessible-syncmedia-pub/tree/main/demos/issue-55-sign-language)

### Technical requirement

* [#55 Synchronize sign language video content with text and audio](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/55)

### User requirements covered

* [#28 The reader can use available text, audio, and sign-language renditions together, in sync](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/28) (partly: text and sign language, with no audio yet)
* [#34 The reader can use an offline version of the publication](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/34)
* [#36 The reader can adjust the size, contrast, and visible signing area of sign-language video](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/36)
* [#41 Playback and highlighting start only when the reader asks for them](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/41)
* [#42 The reader can get at the text directly, without going through playback](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/42)
* [#52 The reader can adjust speech rate and audio or video playback speed](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/52)
* [#53 The reader can control when they move to the next segment, and all tracks remain aligned as they proceed](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/53) (in this case, there's only one timed track to keep aligned)

## Issue 70: synchronize media with an image or part of an image

A comic spread as one JPEG, with overlaid SVG regions for panels, speech balloons and sound effects, synchronized with pre-recorded audio. The SVG provides structure for the JPEG: each panel is defined by SVG regions, and each panel's description and dialogue are HTML inside its region, so screen readers read the comic panel by panel.

* [View the full demo](https://w3c-cg.github.io/accessible-syncmedia-pub/demos/issue-70-images/demo/full/index.xhtml): panel and speech bubble highlighting
* [View the simple demo](https://w3c-cg.github.io/accessible-syncmedia-pub/demos/issue-70-images/demo/simple/index.xhtml): panel-level highlighting only
* [Source](https://github.com/w3c-cg/accessible-syncmedia-pub/tree/main/demos/issue-70-images)

### Technical requirement

* [#70 Synchronize media with an image or part of an image](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/70)

### User requirements covered

* [#20 The reader can stop the audio and read the same part more closely with their screen reader or braille display](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/20)
* [#21 The reader can listen to pre-recorded narration and see the corresponding text segment highlighted](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/21)
* [#38 The reader can use synchronized media with screen magnification](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/38) (panel view)
* [#40 The reader can choose to see only a narrow part of the text, with the current passage kept in view](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/40) (panel view)
* [#41 Playback and highlighting start only when the reader asks for them](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/41)
* [#42 The reader can get at the text directly, without going through playback](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/42)
* [#53 The reader can control when they move to the next segment, and all tracks remain aligned as they proceed](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/53) (partly: each panel can be played on its own, and there's one audio track)
* [#64 The reader can follow audio synchronized to an image (whole or part)](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/64)
* [#66 The reader can hear the text inside an image](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/66)
* [#67 The reader's view moves to the panel being read](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/67)
