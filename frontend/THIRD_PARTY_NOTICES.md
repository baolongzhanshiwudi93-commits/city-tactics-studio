# Third Party Notices

## Fabric.js 7.4.0 (MIT)

Unmodified npm dependency for workbench drawings and vector export.
Source: https://github.com/fabricjs/fabric.js/tree/ce64f450bad811750cb5a75aa749fc1502c644be
The [complete notice](public/FABRIC-LICENSE.txt) is distributed at `/FABRIC-LICENSE.txt`.
City drawing data and converters are maintained separately in `src/domain/`.

## tbleckert/football-simulator (MIT)

The agent-based match simulation design in `src/domain/simulation.ts`
(tactical target positions, player intents, event stream) was inspired by
and adapted from the RealTimeEngine model of
[tbleckert/football-simulator](https://github.com/tbleckert/football-simulator).
The implementation here is a simplified, independently calibrated rewrite;
no source code was copied verbatim. The original project is MIT licensed:

MIT License

Copyright (c) Tobias Bleckert

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## penaltyblog (MIT)

The Dixon-Coles low-score correction idea in the Monte Carlo layer follows
[martineastwood/penaltyblog](https://github.com/martineastwood/penaltyblog)
(MIT). Formula reimplemented; no code copied.

## xG geometry

The distance + shot-angle logistic xG structure follows the public research
consensus around StatsBomb open data. No StatsBomb data is bundled
(their open data is non-commercial / attribution-restricted); coefficients
are from public literature ranges, calibrated in-house.
