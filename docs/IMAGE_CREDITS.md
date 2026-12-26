# Image credits

The team made every image file in this repository, with one exception: `docs/ai-validation.png` contains third-party photos under CC BY 4.0. Keep their attribution with the file.

| File | Source | Third-party rights |
|---|---|---|
| `public/icons/icon-192.png`, `public/icons/icon-512.png`, `src/app/apple-icon.png` | The CampusFound tag logo. The same shape is drawn as code in `src/features/ui/parts.tsx` | None known |
| `public/images/campus-library.webp`, on the sign-in page | A plain color gradient made for this copy. The team's own site uses an Adobe Stock photo here, which can't be passed on as a file | None |
| `docs/images/banner.png` | The logo, name and tagline, drawn as code and saved as a picture | None known |
| `docs/ai-validation.png` | Layout, icons and logo drawn as code. The six object photos are from [Amazon Berkeley Objects](https://amazon-berkeley-objects.s3.amazonaws.com/index.html), used as illustrative examples. They are not the original test photographs | Photos © Amazon.com, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Dataset by Matthieu Guillaumin, Thomas Dideriksen, Kenan Deng, Himanshu Arora, Jasmine Collins and Jitendra Malik. Changed as listed below |
| The other files in `docs/images` | Screenshots of this app in demo mode, with invented data. Desk pictures are cropped | None known |

- **Drawings in the app** are SVG shapes written in `src/features/ui/parts.tsx`.
- **The font** is Archivo, under the SIL Open Font License. The build downloads it from Google Fonts, and it isn't stored here.
- **Test photos** are drawn by the test code. No test photograph is stored here.
- **The demo video** isn't stored here. An earlier cut showed two photos by Justin See (koalazymonkey) under CC BY 2.0, resized. If the final video shows them, they need that credit.
- **The sign-in page** follows the layout and wording of a mockup generated with ChatGPT. The mockup picture is not stored here, and no part of it was copied into an image file.

## Object photos in `docs/ai-validation.png`

| Object | Source image | Dataset item ID | Changes |
|---|---|---|---|
| Red shoe (AI-01, AI-03) | [812IOa8zB0L](https://amazon-berkeley-objects.s3.amazonaws.com/images/original/c1/c1cf1183.jpg) | B07XRGD4QT | Background removed |
| Navy backpack, front (AI-01) | [91JcJjRSoYL](https://amazon-berkeley-objects.s3.amazonaws.com/images/original/90/90169b82.jpg) | B07Q4VNKPZ | Background and maker's mark removed |
| Navy backpack, side (AI-01) | [91Rp2evD0aL](https://amazon-berkeley-objects.s3.amazonaws.com/images/original/14/14d6d638.jpg) | B07QPQ28J1 | Background removed |
| Flap backpack (AI-02) | [91dgWr7rkgL](https://amazon-berkeley-objects.s3.amazonaws.com/images/original/90/9023810e.jpg) | B07JB6343C | Background removed, gray recolored to near-black, strap darkened |
| Yellow backpack (AI-03 to AI-08) | [91nBDJft+mL](https://amazon-berkeley-objects.s3.amazonaws.com/images/original/c8/c8df8ca1.jpg) | B013TGFDEY | Background removed, white recolored to yellow |
| Lookalike backpack (AI-07) | [91st5RiMpGL](https://amazon-berkeley-objects.s3.amazonaws.com/images/original/55/5579e12e.jpg) | B01AIVTGJG | Background and maker's print removed, orange recolored to yellow, gray parts darkened |

All were also resized, and the yellow backpack is tilted once in AI-04. The red shoe in AI-03 is illustrative: the mentor's original photo was not retrieved.

The font in this image is Inter, under the SIL Open Font License.
