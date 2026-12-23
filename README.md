# Spool

A client drops a 3D file and gets the price of printing it. Spool **slices the part in the browser**, shows what will go wrong in the print, finds a better side to print it on, and says which day it will be ready.

**Try it:** https://spool-quote.vercel.app, in English and in [Brazilian Portuguese](https://spool-quote.vercel.app/?lang=pt) (the file never leaves your browser)

![A headphone hook on the plate of a printer, with the places that need support painted purple. Next to it, the price, the day and the options. Below it, a note says that it prints better on another side](docs/preview.jpg)

## What it does

- **Reads** STL, 3MF and OBJ, up to 3 million triangles.
- **Slices** the part in a fraction of a second to a few seconds: walls, solid layers, infill, bridges, support, and the time the head takes to speed up and brake in each corner. It measures the layers, it doesn't write G-code.
- **Warns** about walls that the nozzle can't draw, holes in the surface, pieces that start in the air, places that need support, parts that can fall over, parts that don't fit, and files in the wrong unit. Each warning says what to do, and most of them show where.
- **Turns** the part, when printing it on another side saves plastic or time.
- **Puts a price** on it: plastic, printer hours, work, prints that fail and profit. More pieces share plates, so each one costs less.
- **Promises a day** from the real queue. A print can end during the night, but nobody is there to start the next one until the shop opens.

## How close it is

I sliced 188 open-source parts with Bambu Studio for a Bambu Lab A1 and compared. Spool learned a few multipliers from half of them. This table is about the other half:

| Settings | Parts | Weight: half of them within | 9 of 10 within | Time: half of them within | 9 of 10 within |
| --- | --- | --- | --- | --- | --- |
| PLA, 0.20 mm layers, 15% infill | 90 | **2.9%** | 9.2% | **4.3%** | 13.1% |
| PLA, 0.28 mm layers | 12 | 4.1% | 11% | 4.1% | 11.7% |
| PLA, 0.12 mm layers | 12 | 2.7% | 9.5% | 5.1% | 14.5% |
| PLA, 40% infill | 12 | 2.8% | 6.9% | 4.1% | 16% |
| PETG | 12 | 3.2% | 12.3% | 5.9% | 11.5% |

- **Better side:** it suggested one for 21 of the parts. I sliced them again in Bambu Studio, and it agreed in 19. Together, the 21 went from 1,019 g to 914 g and from 46 h to 39 h.
- **Thin walls:** Bambu Studio leaves out a wall of 0.40 mm and prints one of 0.42 mm. Spool draws the line in the same place.

What these numbers don't say:

- They compare two calculations. I didn't print and weigh these parts. A real print also depends on the filament and on the printer.
- The multipliers come from one half, but I looked at all the parts while writing the slicer. Parts very different from these may do worse.
- The biggest misses are in support: on some slopes it finds much less than Bambu Studio puts there.
- TPU uses the numbers of its profile, but I didn't compare it.
- It only knows the Bambu Lab A1 with a 0.4 mm nozzle. Another printer needs its own numbers in [`profile.ts`](src/engine/profile.ts) and a new comparison.

The test is in [`bench/`](bench). It has the addresses of the parts, not the files:

```sh
npx tsx bench/models.ts                    # downloads the parts
npx tsx bench/slice.ts                     # Bambu Studio, about 6 minutes
npx tsx bench/fit.ts                       # learns from half of them
npx tsx bench/check.ts                     # compares the other half
```

## Use it in a shop

The public page is an example: orders stay in your browser and the other clients are made up. To take real orders, run the server:

```sh
git clone https://github.com/jvsousalima/spool
cd spool
npm install
npm start
```

It needs Node 24 or newer. On the first run it makes a `data` folder with:

- `shop.json`: your prices, hours and number of printers. The ones it comes with are invented.
- `key.txt`: the key that opens the orders on the page.
- `orders.db` and `files/`: the orders and what the clients sent.

The server doesn't trust the page. It slices each file again in a separate process, with limits of time and memory, and uses its own price. If it is higher than the one on the screen, the client has to accept it first. Clients never receive your costs or the names in the queue.

To open it to the internet, put it behind something that does HTTPS, such as Caddy, and set `HOST`, `PORT` and `ADDRESS_HEADER` (the header with the address of the client, for example `x-forwarded-for`).

## Inside

| | |
| --- | --- |
| [`src/engine`](src/engine) | Reads files, cuts layers, measures, finds trouble. No dependencies except `fflate`, to open 3MF |
| [`src/shop`](src/shop) | Price, queue and orders. The page and the server run the same code |
| [`src/page`](src/page) | The page, with three.js, and a worker that slices away from it |
| [`src/server`](src/server) | The server, with what Node already has: `node:http` and `node:sqlite` |

```sh
npm test
npm run dev
```

MIT license. Bambu Studio and Bambu Lab are names of their owner, who has nothing to do with this project.
