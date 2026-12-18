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

## v3 update (2026-12-18): close-range cracking thunder

The user found the previous thunder "too muffled". Analysis showed the 11 BigSoundBank "Thunder #N" recordings are distant
rumbles: 99.5% of their energy lies below about 0.4-1.2 kHz and they contain essentially no energy in the 1.5-8 kHz crack band
(0.00-0.11%). Three real close-range thunderclap recordings were added for the close strikes. All three are **CC0**
("Creative Commons 0", stated on each Freesound page). The original WAV downloads on Freesound need a login, so the
public **HQ MP3 preview** (about 180-190 kbps, full bandwidth up to about 16-20 kHz) was used instead.

| File in app/audio | Source title | Author | Page (license shown on page) | File used | Used part |
|---|---|---|---|---|---|
| `c01` | Closeup Thunder Strike 01 | loganzsound | https://freesound.org/people/loganzsound/sounds/840628/ (CC0) | https://cdn.freesound.org/previews/840/840628_16682330-hq.mp3 | crack at 0.656 s, 7.0 s kept |
| `c02` | Close lightning strike 2018 07 07 | csengeri | https://freesound.org/people/csengeri/sounds/434359/ (CC0) | https://cdn.freesound.org/previews/434/434359_197070-hq.mp3 | crack at 2.037 s, 9.0 s kept |
| `c03` | Lightning Thunder Crack | Infinita08 | https://freesound.org/s/729539/ (CC0) | https://cdn.freesound.org/previews/729/729539_7818039-hq.mp3 | crack at 7.312 s, 9.0 s kept |

Processing (`tools/build_audio_v3.py`): decoded to 48 kHz stereo; the crack transient was located automatically and the clip cut
12 ms before it (0.8 ms fade-in), so the crack fires with the bolt; tail faded out; gentle -3 dB cut at 270 Hz to reduce mud;
peak normalised to -1 dBFS (no compression, crest preserved); encoded to AAC 144 kbps `.m4a` and Opus 112 kbps `.ogg`.
The BigSoundBank rumble files (`t01`-`t11`) are kept for rolling tails and far thunder. CC0 requires no attribution; courtesy credit:
sounds by loganzsound, csengeri and Infinita08 from Freesound.org, and Joseph SARDIN - BigSoundBank.com.

The dry electric snap and the tearing crackle are synthesized at runtime (not recordings).
