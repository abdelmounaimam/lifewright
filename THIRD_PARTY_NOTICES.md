# Third party notices

Code, drawings and data from other projects that are copied into this repository. Each keeps the licence of its authors, and the Apache licence of this repository does not replace it. Packages installed by pnpm are not copied here and carry their own licences.

## AI Elements

The files of `apps/training/src/components/ai-elements/`, and parts of `packages/ui/src/components/message.tsx`, come from [AI Elements](https://github.com/vercel/ai-elements). Changed: they use the components of `packages/ui`, and what the app does not show was taken out.

Copyright 2023 Vercel, Inc.

Licensed under the Apache License, Version 2.0. Its text is the file `LICENSE` of this repository.

## shadcn/ui

The components of `packages/ui/src/components/` began as those of [shadcn/ui](https://github.com/shadcn-ui/ui), `chart.tsx`, `input-group.tsx`, `field.tsx`, `carousel.tsx` and `message-scroller.tsx` among them, and so did the names of the colours in `packages/ui/src/theme.css`. Changed: most are built on other parts, and their looks and words are ours.

Copyright (c) 2023 shadcn. MIT License, whose text is below.

## Sonner

`packages/ui/src/components/sonner.css` comes from [Sonner](https://github.com/emilkowalski/sonner) 2.0.8.

Copyright (c) 2023 Emil Kowalski. MIT License, whose text is below.

## h3

`patches/h3@2.0.1-rc.22.patch` changes a few lines of [h3](https://github.com/h3js/h3), and quotes those around them.

Copyright (c) Pooya Parsa. MIT License, whose text is below.

## MIT License

For shadcn/ui, Sonner and h3:

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Lucide

The light bulb in `apps/training/src/styles.css` is an icon of [Lucide](https://github.com/lucide-icons/lucide). The other icons come from its package.

ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

## Ciqual

`apps/food/src/food/data/ciqual.json` is made from: Anses. 2025. Ciqual French food composition table. Version of 03/11/2025, [Zenodo 17550133](https://zenodo.org/records/17550133), DOI 10.57745/RDMHWY.

[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). Changed: only the names and the values the food app uses are kept, with the state of each food read from its name.

## Open Food Facts

The food app asks [Open Food Facts](https://world.openfoodfacts.org) for packaged products while it runs. A few of its answers are kept as fixtures in `apps/food/src/food/sources/fixtures/`.

[Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

## Google

The "G" of the sign in button (`packages/ui/src/components/google-logo.tsx`, `packages/platform/src/oauth.server.ts`) is a trademark of Google LLC, there only to say that the button signs in with Google. Its [branding guidelines](https://developers.google.com/identity/branding-guidelines) apply, and no licence of this repository covers it.

## Bodoni Moda

`apps/wardrobe/src/components/drawn-glyphs.json` holds the outlines of the letters of [Bodoni Moda](https://github.com/indestructible-type/Bodoni), at one weight. Changed: another format, and only some of the letters. That file stays under the licence of the font.

Copyright 2020 The Bodoni Moda Project Authors (https://github.com/indestructible-type/Bodoni)

SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007

```text
PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```
