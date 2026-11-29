# Changes

What each version of NoteSpin for phones changed. The version is `VERSION` in `sw.js` (Settings → About shows it,
with the build: the date and commit it was published from).

## 1.0.2

- Swiping back to the card lying in front (with two notes, or at the start of the wheel) keeps it at the front. A
  swipe or flick that went on past it, into the wheel's empty stretch, used to carry on round to the last note, which
  came up over it a moment later. Stopping in that stretch now always settles on the note that's waiting right behind
  it: going forward past the last note, the first one comes up; going back past the first note, it comes back.
- Coasting into the empty stretch stops there, with a small bounce, instead of running a long way into it and back.

## 1.0.1

- Letting go of the card wheel keeps the card that's showing. The front card falls once it has turned about 41% of
  the way to the next one; letting go between that and halfway used to swing it back up.
- Past the last note, letting go carries on round to the first (and back from the first to the last), across the
  empty stretch the wheel has with fewer than ten notes, instead of the fallen card standing back up.
- A finger that stops before lifting no longer sends the cards on, and the cards follow the finger from the start of
  a drag.
- The message offering a new version names it ("NoteSpin 1.0.1 is ready").

## 1.0.0

- The first version: the card wheel and the scroll, categories, search, one note at a time, locking, Settings, and
  backups shared with the NoteSpin desktop app (export, and import by merging or replacing). Works offline and
  updates itself.
