# Audio credits and licenses

Every recording shipped in `app/audio/` comes from **BigSoundBank** (https://bigsoundbank.com), recorded by
**Joseph SARDIN** (the author line on every page; some of the thunder pages also credit "Axeline T."). Each sound page states
**"CC0 (public domain): Free and royalty-free"**, and the site's license page
(https://bigsoundbank.com/licenses.html, "Royalty-Free Sound License (CC0-like)") confirms that the sounds may be shared, adapted,
remixed and redistributed, including commercially and in apps, **with no attribution required**.
Retrieved and verified on 2026-12-02. No attribution is legally required (so this is App Store-safe), but the author
asks for a courtesy credit, which we give:

> Additional sounds: Joseph SARDIN - BigSoundBank.com

| File in app/audio | Source title | Page (license shown on page) | Original download | Used length |
|---|---|---|---|---|
| `t01` | Thunder #1 | https://bigsoundbank.com/thunder-s2718.html | https://bigsoundbank.com/UPLOAD/bwf-en/2718.wav | 20.0 s |
| `t02` | Thunder #2 | https://bigsoundbank.com/thunder-2-s3113.html | https://bigsoundbank.com/UPLOAD/bwf-en/3113.wav | 4.7 s |
| `t03` | Thunder #3 | https://bigsoundbank.com/thunder-3-s3114.html | https://bigsoundbank.com/UPLOAD/bwf-en/3114.wav | 11.1 s |
| `t04` | Thunder #4 | https://bigsoundbank.com/thunder-4-s3115.html | https://bigsoundbank.com/UPLOAD/bwf-en/3115.wav | 15.5 s |
| `t05` | Thunder #5 | https://bigsoundbank.com/thunder-5-s3116.html | https://bigsoundbank.com/UPLOAD/bwf-en/3116.wav | 17.6 s |
| `t06` | Thunder #6 | https://bigsoundbank.com/thunder-6-s3179.html | https://bigsoundbank.com/UPLOAD/bwf-en/3179.wav | 10.8 s |
| `t07` | Thunder #7 | https://bigsoundbank.com/thunder-7-s3180.html | https://bigsoundbank.com/UPLOAD/bwf-en/3180.wav | 11.2 s |
| `t08` | Thunder #8 | https://bigsoundbank.com/thunder-8-s3181.html | https://bigsoundbank.com/UPLOAD/bwf-en/3181.wav | 27.0 s |
| `t09` | Thunder #9 | https://bigsoundbank.com/thunder-9-s3182.html | https://bigsoundbank.com/UPLOAD/bwf-en/3182.wav | 22.0 s |
| `t10` | Thunder #10 | https://bigsoundbank.com/thunder-10-s3183.html | https://bigsoundbank.com/UPLOAD/bwf-en/3183.wav | 24.0 s |
| `t11` | Thunder #11 | https://bigsoundbank.com/thunder-11-s3184.html | https://bigsoundbank.com/UPLOAD/bwf-en/3184.wav | 27.0 s |
| `rain` (loop) | Summer Rain on Terrace | https://bigsoundbank.com/summer-rain-on-terrace-s1019.html | https://bigsoundbank.com/UPLOAD/bwf-en/1019.wav | 30 s loop |
| `surf` (loop) | Sea Waves | https://bigsoundbank.com/sea-waves-s0698.html | https://bigsoundbank.com/UPLOAD/bwf-en/0698.wav | 38 s loop |

Source recordings: mono 48 kHz / 24-bit (thunder) and stereo 48 kHz / 16-bit (rain, sea) WAV files. "Thunder #N" pages describe
"a single thunderclap, without rain"; Sea Waves is "waves at the edge of the Atlantic Ocean, between Soulac-sur-Mer and Lacanau, France";
Summer Rain on Terrace is "big drops of summer storm on a terrace".

## What was done to them (tools/build_audio.py)
- Leading silence and the faded tail were trimmed (long recordings capped at about 20-27 s) and a short fade added at both ends.
- Each thunder file was gain-matched to the same loudness and soft-limited to -1 dBFS; a 22 Hz high-pass removes DC / infrasound.
- Rain (30 s) and sea (38 s) were cut from steady sections and cross-faded into seamless loops.
- Encoded to AAC (`.m4a`, Safari / iOS / Chrome) and Opus (`.ogg`, fallback); thunder is mono, ambience is stereo.
- At runtime the app layers, pitch-shifts, filters and mixes them with synthesized elements (the tearing crack, the sub-bass boom,
  wind), a coastal echo, and a compressor / limiter. None of this changes their license status.

Evaluated and **not** used: the "Rain and Thunder" soundscapes (they contain thunder, which can't be looped as a rain bed).
