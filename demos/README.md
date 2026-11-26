# Demos

Working demos of individual technical requirements. Each one's served files are in its `demo/` folder; anything used to make them is in `build/`.

* **Issue 70: synchronize media with an image or part of an image** ([issue](https://github.com/w3c-cg/accessible-syncmedia-pub/issues/70))
  * [View the demo](https://w3c-cg.github.io/accessible-syncmedia-pub/demos/issue-70-images/demo/full/index.xhtml)
  * [View the simple SVG version](https://w3c-cg.github.io/accessible-syncmedia-pub/demos/issue-70-images/demo/simple/index.xhtml): a rectangle per panel, with the panel's text inside it
  * [Source](https://github.com/w3c-cg/accessible-syncmedia-pub/tree/main/demos/issue-70-images)

  A comic spread as one JPEG, with SVG regions for panels, speech balloons and sound effects, synchronized with pre-recorded audio. The SVG is the only structure: each panel's description and dialogue are HTML inside its region, so screen readers read the comic panel by panel.
