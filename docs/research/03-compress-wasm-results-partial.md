# local-engine-compress (PARTIAL — prior WASM results only, work in progress)

| fixture | in KB | engine/variant | out KB | ratio | saved | init ms | run ms | maxRSS MB | parse pdfjs/mupdf/pdf-lib | text same (pdfjs/mupdf) | geom same | PSNR@96 min dB | PSNR@200 min dB | note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| text | 97 | pdflib-orig/objstm | 62 | 0.637 | 36.3% | 800 | 74 | 71 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| text | 97 | pdflib-cantoo/objstm | 96 | 0.982 | 1.8% | 1148 | 74 | 75 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| text | 97 | imgpass/low | 96 | 0.982 | 1.8% | 1370 | 226 | 95 | Y/Y/Y | Y/Y | Y | 99 | 99 | img 0/0 skip: |
| text | 97 | imgpass/rec | 96 | 0.982 | 1.8% | 2067 | 201 | 105 | Y/Y/Y | Y/Y | Y | 99 | 99 | img 0/0 skip: |
| text | 97 | imgpass/strong | 96 | 0.982 | 1.8% | 874 | 157 | 97 | Y/Y/Y | Y/Y | Y | 99 | 99 | img 0/0 skip: |
| text | 97 | mupdf/gc | 62 | 0.637 | 36.3% | 85 | 227 | 87 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| text | 97 | mupdf/gc-clean | 60 | 0.619 | 38.1% | 51 | 184 | 85 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| text | 97 | qpdf-nes/objstm | 61 | 0.624 | 37.6% | 41 | 392 | 66 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| text | 97 | qpdf-nes/optimize-images | 61 | 0.624 | 37.6% | 23 | 127 | 66 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| text | 97 | gs-okathira/screen | 39 | 0.401 | 59.9% | 49 | 1729 | 123 | Y/Y/Y | Y/Y | Y | 82.95 | 82.8 |  |
| text | 97 | gs-okathira/ebook | 39 | 0.399 | 60.1% | 53 | 1855 | 123 | Y/Y/Y | Y/Y | Y | 82.95 | 82.8 |  |
| photos | 5979 | pdflib-orig/objstm | 5977 | 1.000 | 0.0% | 430 | 47 | 83 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| photos | 5979 | pdflib-cantoo/objstm | 5978 | 1.000 | 0.0% | 907 | 36 | 90 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| photos | 5979 | imgpass/low | 463 | 0.077 | 92.3% | 1007 | 2493 | 253 | Y/Y/Y | Y/Y | Y | 51.2 | 48.69 | img 6/6 skip: |
| photos | 5979 | imgpass/rec | 163 | 0.027 | 97.3% | 945 | 1840 | 235 | Y/Y/Y | Y/Y | Y | 46.9 | 44.26 | img 6/6 skip: |
| photos | 5979 | imgpass/strong | 73 | 0.012 | 98.8% | 829 | 1515 | 261 | Y/Y/Y | Y/Y | Y | 42.17 | 40.19 | img 6/6 skip: |
| photos | 5979 | mupdf/gc | 5977 | 1.000 | 0.0% | 134 | 209 | 115 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| photos | 5979 | mupdf/gc-clean | 5977 | 1.000 | 0.0% | 299 | 78 | 110 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| photos | 5979 | qpdf-nes/objstm | 5977 | 1.000 | 0.0% | 25 | 85 | 121 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| photos | 5979 | qpdf-nes/optimize-images | 5977 | 1.000 | 0.0% | 24 | 88 | 121 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| photos | 5979 | gs-okathira/screen | 1071 | 0.179 | 82.1% | 47 | 3270 | 148 | Y/Y/Y | Y/Y | Y | 41.27 | 38.45 |  |
| photos | 5979 | gs-okathira/ebook | 3276 | 0.548 | 45.2% | 81 | 5314 | 175 | Y/Y/Y | Y/Y | Y | 56.69 | 49.21 |  |
| png | 7202 | pdflib-orig/objstm | 7201 | 1.000 | 0.0% | 476 | 36 | 86 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| png | 7202 | pdflib-cantoo/objstm | 7201 | 1.000 | 0.0% | 2123 | 66 | 96 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| png | 7202 | imgpass/low | 1553 | 0.216 | 78.4% | 1616 | 662 | 160 | Y/Y/Y | Y/Y | Y | 49 | 46.14 | img 1/5 skip:lineart-kept×3,decode-array×1 |
| png | 7202 | imgpass/rec | 1478 | 0.205 | 79.5% | 1179 | 630 | 163 | Y/Y/Y | Y/Y | Y | 46.81 | 43.99 | img 1/5 skip:lineart-kept×3,decode-array×1 |
| png | 7202 | imgpass/strong | 310 | 0.043 | 95.7% | 990 | 1032 | 172 | Y/Y/Y | Y/Y | Y | 32.98 | 25.18 | img 4/5 skip:decode-array×1 |
| png | 7202 | mupdf/gc | 7201 | 1.000 | 0.0% | 53 | 52 | 123 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| png | 7202 | mupdf/gc-clean | 7201 | 1.000 | 0.0% | 67 | 127 | 122 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| png | 7202 | qpdf-nes/objstm | 7092 | 0.985 | 1.5% | 33 | 2839 | 118 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| png | 7202 | qpdf-nes/optimize-images | 1325 | 0.184 | 81.6% | 24 | 1346 | 114 | Y/Y/Y | Y/Y | Y | 45.74 | 40.49 |  |
| png | 7202 | gs-okathira/screen | 458 | 0.064 | 93.6% | 51 | 1144 | 147 | Y/Y/Y | Y/Y | Y | 25.91 | 21.85 |  |
| png | 7202 | gs-okathira/ebook | 1549 | 0.215 | 78.5% | 48 | 2585 | 163 | Y/Y/Y | Y/Y | Y | 28.25 | 23.12 |  |
| scan | 12171 | pdflib-orig/objstm | 12169 | 1.000 | 0.0% | 523 | 50 | 101 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| scan | 12171 | pdflib-cantoo/objstm | 12170 | 1.000 | 0.0% | 907 | 53 | 107 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| scan | 12171 | imgpass/low | 6206 | 0.510 | 49.0% | 918 | 11265 | 356 | Y/Y/Y | Y/Y | Y | 28 | 24.11 | img 8/8 skip: |
| scan | 12171 | imgpass/rec | 2592 | 0.213 | 78.7% | 1684 | 7820 | 324 | Y/Y/Y | Y/Y | Y | 36.76 | 26.78 | img 8/8 skip: |
| scan | 12171 | imgpass/strong | 1012 | 0.083 | 91.7% | 1292 | 3368 | 261 | Y/Y/Y | Y/Y | Y | 24.9 | 19.41 | img 8/8 skip: |
| scan | 12171 | mupdf/gc | 12169 | 1.000 | 0.0% | 53 | 64 | 147 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| scan | 12171 | mupdf/gc-clean | 12169 | 1.000 | 0.0% | 84 | 62 | 150 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| scan | 12171 | qpdf-nes/objstm | 12169 | 1.000 | 0.0% | 28 | 134 | 161 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| scan | 12171 | qpdf-nes/optimize-images | 12169 | 1.000 | 0.0% | 24 | 115 | 164 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| scan | 12171 | gs-okathira/screen | 1043 | 0.086 | 91.4% | 61 | 1286 | 160 | Y/Y/Y | Y/Y | Y | 17.51 | 13.74 |  |
| scan | 12171 | gs-okathira/ebook | 2930 | 0.241 | 75.9% | 55 | 1938 | 189 | Y/Y/Y | Y/Y | Y | 37.33 | 27.36 |  |
| mixed | 1382 | pdflib-orig/objstm | 1368 | 0.990 | 1.0% | 574 | 51 | 73 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| mixed | 1382 | pdflib-cantoo/objstm | 1380 | 0.999 | 0.1% | 1145 | 39 | 78 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| mixed | 1382 | imgpass/low | 269 | 0.194 | 80.6% | 1922 | 1384 | 219 | Y/Y/Y | Y/Y | Y | 52.92 | 52.65 | img 2/4 skip:lineart-kept×1,decode-array×1 |
| mixed | 1382 | imgpass/rec | 140 | 0.102 | 89.8% | 1826 | 963 | 186 | Y/Y/Y | Y/Y | Y | 49.44 | 47.72 | img 2/4 skip:lineart-kept×1,decode-array×1 |
| mixed | 1382 | imgpass/strong | 89 | 0.064 | 93.6% | 1112 | 571 | 177 | Y/Y/Y | Y/Y | Y | 44.87 | 41.25 | img 3/4 skip:decode-array×1 |
| mixed | 1382 | mupdf/gc | 1368 | 0.990 | 1.0% | 56 | 143 | 90 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| mixed | 1382 | mupdf/gc-clean | 1365 | 0.988 | 1.2% | 46 | 112 | 87 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| mixed | 1382 | qpdf-nes/objstm | 1363 | 0.987 | 1.3% | 24 | 93 | 72 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| mixed | 1382 | qpdf-nes/optimize-images | 1363 | 0.987 | 1.3% | 28 | 278 | 73 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| mixed | 1382 | gs-okathira/screen | 530 | 0.383 | 61.7% | 48 | 3836 | 136 | Y/Y/Y | Y/Y | N | 38.06 | 35.92 |  |
| mixed | 1382 | gs-okathira/ebook | 585 | 0.423 | 57.7% | 48 | 5501 | 155 | Y/Y/Y | Y/Y | N | 41.39 | 39.11 |  |
| optimized | 257 | pdflib-orig/objstm | 257 | 1.000 | 0.0% | 673 | 44 | 70 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| optimized | 257 | pdflib-cantoo/objstm | 266 | 1.035 | -3.5% | 1309 | 47 | 76 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| optimized | 257 | imgpass/low | 257 | 1.000 | 0.0% | 2053 | 1104 | 110 | Y/Y/Y | Y/Y | Y | 99 | 99 | img 0/8 noGain->orig skip:no-gain×8 |
| optimized | 257 | imgpass/rec | 257 | 1.000 | 0.0% | 1618 | 948 | 120 | Y/Y/Y | Y/Y | Y | 99 | 99 | img 0/8 noGain->orig skip:no-gain×8 |
| optimized | 257 | imgpass/strong | 119 | 0.465 | 53.5% | 1928 | 484 | 121 | Y/Y/Y | Y/Y | Y | 40.81 | 39.64 | img 8/8 skip: |
| optimized | 257 | mupdf/gc | 257 | 1.000 | -0.0% | 51 | 73 | 87 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| optimized | 257 | mupdf/gc-clean | 257 | 0.998 | 0.2% | 63 | 203 | 87 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| optimized | 257 | qpdf-nes/objstm | 257 | 0.999 | 0.1% | 24 | 61 | 66 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| optimized | 257 | qpdf-nes/optimize-images | 257 | 0.999 | 0.1% | 26 | 73 | 67 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| optimized | 257 | gs-okathira/screen | 259 | 1.006 | -0.6% | 56 | 1071 | 123 | Y/Y/Y | Y/Y | Y | 39.38 | 38.2 |  |
| optimized | 257 | gs-okathira/ebook | 252 | 0.980 | 2.0% | 51 | 700 | 123 | Y/Y/Y | Y/Y | Y | 80.55 | 80.46 |  |
| edge | 5130 | pdflib-orig/objstm | 5128 | 1.000 | 0.0% | 442 | 41 | 82 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| edge | 5130 | pdflib-cantoo/objstm | 5129 | 1.000 | 0.0% | 848 | 44 | 89 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| edge | 5130 | imgpass/low | 3515 | 0.685 | 31.5% | 1251 | 776 | 137 | Y/Y/Y | Y/Y | Y | 47.85 | 46.67 | img 3/9 skip:cs-/DeviceCMYK×1,cs-/Indexed×1,bpc-1×1,imagemask×1,decode-array×1,bpc-16×1 |
| edge | 5130 | imgpass/rec | 3354 | 0.654 | 34.6% | 1314 | 640 | 144 | Y/Y/Y | Y/Y | Y | 44.71 | 42.07 | img 3/9 skip:cs-/DeviceCMYK×1,cs-/Indexed×1,bpc-1×1,imagemask×1,decode-array×1,bpc-16×1 |
| edge | 5130 | imgpass/strong | 3317 | 0.647 | 35.3% | 1920 | 523 | 135 | Y/Y/Y | Y/Y | Y | 40.73 | 38.97 | img 3/9 skip:cs-/DeviceCMYK×1,cs-/Indexed×1,bpc-1×1,imagemask×1,decode-array×1,bpc-16×1 |
| edge | 5130 | mupdf/gc | 5128 | 1.000 | 0.0% | 85 | 94 | 111 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| edge | 5130 | mupdf/gc-clean | 5127 | 1.000 | 0.0% | 53 | 53 | 107 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| edge | 5130 | qpdf-nes/objstm | 5984 | 1.166 | -16.6% | 24 | 1635 | 105 | Y/Y/Y | Y/Y | Y | 99 | 99 |  |
| edge | 5130 | qpdf-nes/optimize-images | 1724 | 0.336 | 66.4% | 24 | 1156 | 90 | Y/Y/Y | Y/Y | Y | 50.38 | 47.29 |  |
| edge | 5130 | gs-okathira/screen | 115 | 0.022 | 97.8% | 45 | 3069 | 143 | Y/Y/Y | Y/Y | Y | 32.32 | 28.18 |  |
