# Third party notices

Code and data from other projects that are copied into this repository. Packages installed by pnpm carry their own licences.

## Sonner

`packages/ui/src/components/sonner.css` comes from [Sonner](https://github.com/emilkowalski/sonner) 2.0.8.

MIT License

Copyright (c) 2023 Emil Kowalski

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Ciqual

`apps/food/src/food/data/ciqual.json` is made from: Anses. 2025. Ciqual French food composition table. Version of 03/11/2025, [Zenodo 17550133](https://zenodo.org/records/17550133), DOI 10.57745/RDMHWY.

[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). Changed: only the names and the values the food app uses are kept, with the state of each food read from its name.

## Open Food Facts

The food app asks [Open Food Facts](https://world.openfoodfacts.org) for packaged products while it runs. A few of its answers are kept as fixtures in `apps/food/src/food/sources/fixtures/`.

[Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
