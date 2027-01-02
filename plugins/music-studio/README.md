# Music Studio

Plan a song with a teammate, hear a free sketch of it, and have music models record it.

![A song in Music Studio: its sections over the sound, the lyrics as they are sung, its takes, and the conversation with Producer](screenshot.png)

![Every song in Music Studio, each drawn as its sections, under the box to start a new one](screenshot-songs.png)

- **The first page** has a box to say what you want to hear, and every song, drawn as its sections. You can play one right there.
- **The conversation** with Producer is beside the song, one for each song. Producer isn't on your list of teammates. Others can still hand it a song to start. When it asks you something, the tab counts it and the song says so.
- **The plan** holds the sound, tempo, key and sections, each with its chords, energy and lyrics. Producer writes it from what you ask for. You can change every field by hand, and undo.
- **A sketch** plays the chords, tempo and energy with plain sounds near the instruments you name. It is made on your computer and costs nothing. Each change of the plan gets a new one by itself. While you change the plan by hand, a sketch you haven't played makes room for the next.
- **A take** is recorded by a music model. The price is on the button, and only you can press it: Producer can't spend your money.
- **The player** shows the sections over the sound. Going from one take to another keeps your place in the song. You can repeat a section, and the lyrics follow the singer where the model says when each word is sung.

| Music model | Key | Price | Good to know |
| --- | --- | --- | --- |
| ElevenLabs Music v2.5 | `AI_GATEWAY_API_KEY` | $0.15 a minute | Keeps to the length of each section, and can make one section alone. Takes the chords as a hint. |
| Google Lyria 4 | `OPENROUTER_API_KEY` | $0.10 a song | 45 seconds to 5 minutes. With "Build on the sketch" it hears the sketch, and keeps to its chords. |

Prices are those of January 2027. Each take shows what the maker charged.

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/music-studio --out /tmp`
2. In Workstation, open **Settings → Plugins**, add `/tmp/music-studio-1.2.0.fsd-plugin`, approve it and restart.
3. Press the speaker on the left rail, and **Show me a sample**. Press play.
4. Go back to **All songs**, say what you want to hear in the box at the top, and press Enter.

The sample and the sketches need no key.

## Good to know

- The music models are called straight, so what they cost isn't in Workstation's own count of usage, and the list of models you turned on doesn't apply to them. Each song shows what its takes cost.
- A take goes on when you leave the page. If Workstation is closed while one is made, it is shown as failed and isn't tried again by itself. The maker may still charge for it.
- Music models refuse artists' names and lyrics of existing songs.
- Before you publish a take, read its maker's terms on using what it makes.

## Remove it

**Settings → Plugins → Remove**.
