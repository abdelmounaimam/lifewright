# Where this data comes from

`ciqual.json` is made by `scripts/ciqual-import.mjs` from the Ciqual 2025 table. It keeps the names in French and in English, and the values the app uses; the state of each food (raw, cooked, dry) is read from its name.

> Anses. 2025. Ciqual French food composition table. Version of 03/11/2025. https://zenodo.org/records/17550133, DOI 10.57745/RDMHWY

Licence: [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). Whoever reuses this file names that source. The Apache licence of the repository does not cover it.

Packaged products are not in this repository. The app asks [Open Food Facts](https://world.openfoodfacts.org) when a person searches or scans, and keeps the answer in its own database. They are available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/): a database made from them and given to the public stays under that licence, with the source named. The fixtures of the tests (`../sources/fixtures/`) are a few of its answers.
