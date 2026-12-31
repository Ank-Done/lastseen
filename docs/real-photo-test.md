# Test with a real phone

Everything in `src/see` has been measured on rendered pictures only. This test measures it once with a real
phone: one printed page, ten photos, a tape. It takes about fifteen minutes.

## What you need

- A printer, a ruler, tape to stick the page, a tape measure of 3 m or more.
- A wall with 3 m of free floor in front of it and 2 m free to the right.
- The phone. Use the main camera at 1x: no zoom, no wide lens, no portrait mode, flash off.
  An iPhone must save JPEG: Settings, Camera, Formats, "Most Compatible".

## 1. Print

Print `docs/real-photo-test-letter.pdf` (Letter) or `docs/real-photo-test-page.svg` (A4, open it in Edge) at 100 %, "actual size", not "fit to page".

Measure with the ruler and write down:

- the line at the bottom: it must be 100 mm;
- the width of one black frame, outer edge to outer edge: it must be 70 mm.

If they differ by more than half a millimetre, keep the numbers: the script takes them (see step 4).

## 2. Stick and mark the floor

Stick the whole page flat on the wall, upright, its middle at the height where you hold the phone (about chest
height). No folds, no reflections of a lamp on it.

Hang the end of the tape at the wall under the middle of the page and lay it on the floor, straight away
from the wall. Put a small piece of tape on the floor at 50, 100, 150, 200 and 300 cm.
From the 100, 200 and 300 cm pieces measure 100 cm to the right, parallel to the wall, and mark those three
spots. From the 200 cm piece also mark 200 cm to the right. ("Right" is your right when you face the wall.)

## 3. Ten photos, in this order

Hold the phone upright, at the height of the page, with its camera lens over the floor mark. Aim at the page so
that it is somewhere near the middle of the picture. Hold still; a blurred photo is worth nothing. If one goes
wrong, delete it and take it again before the next one, so that the order stays.

| no. | from the wall | to the right | how |
|---|---|---|---|
| 1 | 50 cm | 0 | upright |
| 2 | 100 cm | 0 | upright |
| 3 | 150 cm | 0 | upright |
| 4 | 200 cm | 0 | upright |
| 5 | 300 cm | 0 | upright |
| 6 | 150 cm | 0 | phone turned on its side |
| 7 | 100 cm | 100 cm | upright, turned towards the page |
| 8 | 200 cm | 100 cm | upright, turned towards the page |
| 9 | 200 cm | 200 cm | upright, turned towards the page |
| 10 | 300 cm | 100 cm | upright, turned towards the page |

In photos 1 to 5 put the page once in the middle, once near a corner of the picture, as you like: the edge of
the picture is where a lens bends most, and that is one of the things being measured.

## 4. Get the photos to the PC and run the script

Copy the ten files as they are (by cable or from the cloud folder, at full size) into an empty folder.
Do not send them through a chat app: it shrinks them and removes what the phone wrote about its lens.

Exactly ten files, in the order taken, need no renaming. If there are more or fewer, name each one after its
spot instead: `d150.jpg` (150 cm from the wall), `d200s100.jpg` (200 cm from the wall, 100 cm to the right).

    node src/see/testing/real-photo.mjs <folder>

or, if the ruler did not read 70 and 100 mm:

    node src/see/testing/real-photo.mjs <folder> <frame width in mm> <length of the line in mm>

It needs Python with Pillow. It is a heavy job (about a minute): on this PC it goes through the queue.

## 5. What comes out

`<folder>/errors.md`: one line per photo with the tape's numbers, what the photo gave, how far off it was, the
doubt the program stated, and whether the truth was inside that doubt. Above the table:

- whether the lens was read from the photo file or guessed, and what the ten photos themselves say the lens is
  (focal length and bending); the two should agree within the stated per cent;
- the distance between the two marks as measured from the photos (printed: 100 mm). This check does not depend
  on the tape or on how you stood;
- how many photos were inside their doubt, with the lens from the file and with the lens measured from the photos.

What is good: the marks read in all ten; "inside" in nine or ten of ten; the distance between the marks within
1 mm. The tape and the hand are good to about 2 cm, so errors below that cannot be told from none.

What to send back if it is not good: the folder with the photos and `errors.md`.

## What this test does not cover

Marks in several rooms and the walk between them, labels on things, finding the place of a photo without marks,
dim light. It tests reading the marks, the lens, and the camera's place from two marks: everything else rests on these.
