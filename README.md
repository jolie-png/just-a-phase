## [just a phase](https://jolie-png.github.io/just-a-phase/)

will you still like this artist in six months? type in someone you just found and get the odds. or add your spotify history and see your top 5 without the artists you dropped or the songs you slept through.

built with plain html, css and javascript. your files are read in your browser and never uploaded.

**the odds** come from the listening histories of 32,000 people on deezer in 2023. about 1 in 4 of their new favorites lasted six months. the data only covers popular artists.

**the sleep part** learns how often you usually skip or pick a song, then looks for nights when that stops for hours. it's been tested on simulated listeners so far. to run that test:

```
node test.js
```

jolie, the example listener, is made up.

### credits

- 2023 data: [deezer organic listening events](https://zenodo.org/records/17154089), tran et al., 2025, CC BY-NC 4.0. the percentages are my own analysis.
- 2005 to 2009 comparison: [last.fm listening data](https://zenodo.org/records/6090214)
- fonts: ibm plex mono and space mono, both under the [SIL open font license](https://openfontlicense.org)
