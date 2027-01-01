'use strict';
/**
 * digits.js - BMW's own numbers on the right gauge (80 60 40 20 0, Power %), where the music backdrop covers them. The cluster draws
 * our picture over BMW's gauge; in BMW's own music widget the numbers lie on the cover. So the part of each number the cover hides is
 * drawn again on it, in BMW's shape and place (Dec 30, Aref: exactly like BMW; holes round the numbers looked like holes, Dec 16).
 * Traced from his photo of Dec 29, placed by his photos of Dec 30, where our own drawing (its place
 * known) and BMW's numbers show side by side, ~0.3 px (the test grid's labels, read as its lines, put them 4 px to the left).
 * Each: x, y, w, h (cluster px), 4 bits a pixel, zlib, base64.
 */
const zlib = require('zlib');
const NUMS = [
    [1334, 74, 70, 52, 'eNrtlD8sA1Ecx38tVTX1GQxEQtqV4BJjI+66MFRCDSKpgYRJByu1SboYRILFYvEvscoVi8SgiMXSqqRd625AG6J33r/evSsRo4jfcO/9vve53+/33u/eA/gT5kIOLzi7ktzb25iWO5kvhec299XdDVnpZUTLoWZSM7TMAhGGcjoTHnMXAxRZNG0rYsn7IAh3hPDogmIeAYREv+LHSKOomHmAhOgbBPE5kALAKnmDC6PRjQ6OVFQ1nU5fsyjzeNhRZCkcveEISVT2A0L+NhaFIGwhCY54sfJMlSY8e6KI0UOFeQEpUMVnIeZnJG8hGI5ZSILH+x6hswYrUaONDFQTUcSDxxcrSl6MEhOQ13B0PDo2iWe3IlKNUod30SA7SR+4R5FPiWBJbEkPQ0asRBTuEhvbwTpdgzg6GwfoxsOUA3Hr1X9OZ4t2IiO83LexGWVUmsBKiSFxJ8Je8OWXRSTyJVL6Hqln+2zXEuEzUkv5p4jHRliiEEfIol8Rakaoxa5l2ULiHKlsqSlVPSANZci5NBhU5G0him1vAO10HzXN0Ph2g+srxNERcIlHmBTe5UBoQ89qTmOr6L+TAwvDQqZH/JH71BaKa/wGmjvJ4do0LbNOr5zm/mTqKnufvTye7rXuKRSQA4rUZ99diBr826+wD9V3ls0='],
    [1466, 92, 76, 54, 'eNpjYBgF5AAhJSUlQUEBKI9RSdktNTQ0NUQRoYLRpHL1XRA4cxMszBSx59679///v///7/Y0uMYaoAgU/LutwMCQ+x8JTICqYkMW/F/AwHgfmX8RqooHRdUCBmYU/kOoKlkU0QaIqn/v3r17ew/JLDmI4Hsw8UcBrOpnsJGxkqIGmqojJsYuLs7KRiaODAwsQP4jsAwLmqoFSEFHqipmJFWyaKqYsZolixR2+FVhN4sVTdUGolQdjihLX9XeUershE/VX2jIv3utwMCEUxVybDPhdD16bBNWxfQel43/7r27d+f0fQKqrgCTvaJgPFzVZ7S4Qg4vPRJUgVz/GW7jQ6JUXcSjCntIoLsLe/o6AGb5w1U9xmrWFdOUUNeU+WBTQaq+A0NGScgKPVRB2fvff7AqZiD739m7wHB+TyAeMfO2zH/UcgFVFSx9cqOIBoBtRBQvAbCctQ9J8AawJKq5B+e/XQJP6MJZd8EOfXdmZzKouGJU7Zh1DlhO3F5RaohcEgoKmYSVpxoJIJWNxsZGgqNVxJABAOwxdjQ='],
    [1572, 142, 78, 52, 'eNpjYBgFAwEYhZSNlQQFBTDEBYHAxAUsLpK1a8/de+/e3b27IxhNYc7Zu3fvvH8/AcgUP/8fDv4tQlEl8R4ivAFo7v7/SOA7irL6/3BlLMiq/v9AVsUONez/AQYGVtzK/EDOeA8xDaTsb2mIi4uLB5oypvtAgaX1CGUQSRY0ZTJA/m8BO3RlzKjKGOcD+U8YZBFewKqMDeTWAgY9bJZ+R/XALwawMqhPIZIg1jeEnaBQP4RFGRuKMklQaDgwMCB5AZuyfCjPHqHsG9zSrzBVrO/BHkAx7Rum23RBHhDApgzZUsb1EA9AvLAAlzJmoJ1/DWDKJuAKEE4g+xkDTFkDxIwfGMqkgezNwATOwAgK5c3OOAIEFO0nZ+3evXoPKJn8e4VkGhuaaUjgjwAbVtOksCmDBCo7kjJxVGW/GBDK2JBigfU+WtrHroypa/WZ3bt3zygvXwcUfZWI5CIO5DgFZXcBAWisTYCY8TssxSQkrRZZGQNy5EKDFwGIVPYYlzJ2FGUbMZTpQNId63skVX8dMJRJvQOndQaPtfDyaJsTZtHHZByWAmG4VsxauWpme6qTwGiFQAcAAGLRPho='],
    [1664, 217, 78, 52, 'eNpjYBgFlAJBFI6goqCgIJoKYdf08opV01NDIBJMbrPPnL179+6dXcXGAnBFanPu/YeAf2eWAPmaZ9//hwm8mwhTxXL/PwL8App1Hon//zFMmQyy6D8BBlZk/v/vMGX+KMoMGNhRlP2EKYuDuwOijANI/SlNCwkNzUJWxpwGBKGhLs4qQJf/UwArg1jFgqwMDhjvw037hk/ZeTRlIM/8wIyH83BLIcrYsSoDW6rAwImi7CdxylBMExRSUjZSfQ93G8SnbCjKRCI699y9e+/u6v9oylBMY5r7/j0i1A0YuLBbKoUSOcjK2JDj1A5Z1R8BJC/gVgaUx+FTkLJbM1fN7OjoaC9zYECzFEVZIVLgcKEECIqlCUjKcLhNF8gpQFIGCrcv2JUloFn6FZ5CviPnBWRl3HBl7HDrcShDuO0bsqVNxsrGrs6hYWmtEGU/FAWBGV8T3bR3QACLBZDb/t05vfvMmXPoyhAZUAGsDAG+IlsKB38F0JRdgimzRRb9DQlehOkNMGXaaGUB01yEordL4SUSy6zVq1aumt5RXl5eMTMRlCfcyyrP3L377lapsyJyThDAUiYKCZk4Eld8KgsQpUwtiChlLGXEWWtWQpQy1o5AYpQxdbYS5QvLmQ5EeWJVM1Gu85hhQJRxHcUgCgA920hH'],
    [1738, 315, 50, 58, 'eNpjYKAvUBbAFBNUMnYJX9meFhpsbIQkrFK59967d/9B4N+7N8ucYOJW9/+jgDcOEHEmNPH//xsgElzo4v83QiRkMSQuIUn8u7N716pVu8/cR5KQAbGvKoI9IRgH4lyBSOiC2AehLrQDqxJAsGESfmAdAgj2JRQJCNsWlwSKHf4gzmUk+zYiS0C162HoIEkiHknCDpcOsAsvYpHwxyWBGSSEJPxxScQj2xGPpMoflwSKc5E5mHYcxNSNoioeI84vYnEVsh1+GKF7kBiJQ1CJeqR4Btv3IsTVJSQkovw8kg6wxP9379/9gyVqFAlkcBApwaGABUipHQUEQCTY36OJ/4Jma8aos8jCf3cGwrOzUNbZu8D8/Pbu3TunVwShFABCwBJASUnIRBFHoaGEQ5zRCYcEUxIOCRZcEmKJOCTUcUmY45JwT8Dh2nQHHK5NN8Dh2nIFBAcAFJ/yIg=='],
    [1472, 582, 158, 48, 'eNrtlsFrU1kUxs/re0mTunmKUjEuojKImEVABB1SqFIXYgtxwMpAC5EZRZBChYpVLLSbGXAI1JUoBgoVwdaAcRBU+hamtaWau5lpmzTvnv/F79wkbWJS6cAMzCJnkZZ33/ndc7/z3ZMQtaMd/1V03Pz9svw9k/pXcJeYy1EiW0222Kqvr+/6jXP/pDilFY8ShXWyefEkS3y+vXtcmGdPcJ6o33ebFwcMjou7x8V0vMNbJ8quUyvc6vxLxTq6Y7q1VcQ+85lAVekNclSuxcsJnib3B8WpxkyyavnHF1alj/bdfbe+xE1GmWiiSCHRrwVOng6xbPXzwodrAN0HOjCPxwcLUQoq5i+9csSHrHslowe4kSJ1cW9LnLS7i/8m+pFNZicvIlvETug4HcJDfVveW6jiBnyDa9kJ5E3jMyS4rGSO4v81yV5CInBpfu/xCtEwFn0jcI+GdkXKLtF3cHloqwuKl1HdBsThEmrwXUdtut0KhYywHjtfzUhZ3rrD09bglXhrXJg/UoQ/Hbmo/KitSlIpFMqWcNYpojQMO4yNKhHhP89yLsxJ6LDitsQleAZJvWRl0JksivFYux1qg/o5Xlkd4JovArgVOtnj783g/JNNuBncmywnLa9cpU/Ap2pBx230ZEQMGUHtPWZbEw9QFZwX4OVb0rCGOMwr9+ZecRm1FKsiJjgV4Ic86mCnCX3nxvgz4BLbOPvpu7ij8iFO2Wq9CWfiDdksS45aQzGTYb7KMyEcJV1ZzqPsunO5YuIIdIC6jRExr69GyRGvGGiIc3v0KfUxAh0zFdxM1Z/bdtXRGHRIl5tw/pO5x2Z8/SXVARfkxZh2s3nzvh4b/PXClSha0YBLb5q7O9GMq3bMVosGt4aBtjZUpszGMOyPtmzf7fqZtyiTRajf4l5X77wnrQhKr7KlTBEezpTEzsl6Q9VCZI1hySvuVJ3lySUMi2/SPuZZTMtQG+BHRAdeVA1VP/Pg8GkbjWuMPTBBJTIypMyAGWI47rD0E7Nh07XSEDFWO0Xl3bI09/MfnNsR18/LR/Z7ohW6ncOCAAIYMuLKRpyjlkRsDIVvL23XFq4TI6Ag1x8nhjQhNmo9EJ/MUqPvggoS0IlC4Tk14Wq7WuIxPWX6gRod5ct4C+L2wpV0cK5uWloXzKg6epSacVsd635VKLw1Nhgfw+fpn8zTY4O/RHf/veT8Vvf90HfMbf/IaUc72vE/ia+FttVk'],
];
/**
 * The left gauge's, for the full map (Dec 30: it covers both rings, so BMW's numbers there are drawn again): 200 160 120 80 60 40 20 0 and the
 * "mph" beside the 0, from his photo of Dec 30 (rectified to cluster px with the right side's fit, so the places are good to ~3 px
 * where the right side's are ~0.3). Now 200 and 160 too: the map runs up to y 93.
 */
const LEFT = [
    [644, 68, 100, 38, 'eNq9lT9oE1Ecx19Po83V4a52M4X2qotY0F5XoaUvzoI5qAhSh1xwc8p1kg6FXnDJ4lBBCDi1BokuoqlaN4eTUh0ESRPspGAvg2JrbS/+3nuXvHevF6xLf8vl98v73O/Pfd97CB2N9eiGMTKma4dd3z9d9jbAvBfzQzRwOue4rjO7kL3GfKSY4ziXzeKxYeoeLzdboQWfJyDh7Vfcv0VWnHvo+wG4/lZtntSRbAn2EaFEU/D3IEuiwf3gHSApkfiFkCr6rTlpQXBRCmwj1BchigiNRgJXIenKywfLy9VqlZS/w96wazu5xcIaIwZJdV51peaRemfIbMOZDTQoQXJs0sAFTjzT4BPoN0OibcoaJUgf6zSQ4kSJBkYlogeI312IIg1chl93ROJNDFFiby52cszF5/hCA2c4wasScygNiSAzqMT1oZtXCouFpfw0DG+XaYDNSuVERcxxrOwzXRDp/IkhUhEC+jgpflEgeiPEagyh/h9RlHS0c1gi8KlRtSdlYpA9+CclxCPDNKdMjNNDbN2BHKtiH31Mwh2LVvW2CzEhEGR2PzrEulhVlxz/IMI+ZqSqfooErypUsSrJixNJTkTErEoSPkCckgkS/+TYOSdv5+1J1se2ThacZyomxIfONq5I59VXhE7AY//xkuu6T9icSaPfrAzG+C4jekViT6MEt822jIgsmoyIaHdfQ4l4om0lFH0n5FDEU7T1VCqC7qg6pGzyMxHdqPP/v8OhqbwWtwM57s+mrUwaY8u27Fl6lg/c895D1VsbtfuX6O1wvc62aeA/n+xypehwBRnD/ArqHxm3bSszZWhHdAf+BZp2UZo=', '200'],
    [476, 80, 88, 38, 'eNq91T9IG1EYAPDvYv3X6U4c/FMhraWDdIgcguAimCyOtRGn0qUn6FBBmkzFbo04qJuKoJO08f9YTxBdVEwI2k00oSoiFe8Go1ELud577+69d/EOdGi/Je/l/Ti++76XLwD/KSTJ+0yQpIqmWPQNXjdFB2fVeHzsa4dIDuuDYUVROl6QB7SvqkndMPJ9AL7ejGFFfrPRPHs1lNbQTjtMzATM/YB1ugdQbXBx7gdhgdvvB5i9BHjGW+M9+DL8vs9h6xx2BIp0fr8O8M5aZgvtF3jisLsAVavJg0NiUQ6/YxPj8e9qXF0J4OfefeiMRroniTULKr3Uqd3gyonsMV4V68SiMmaoXXK1aPXLsilqpz3tkcPWFlhUs0s3e0Xs8kPsNUCNaX+CKEgisyQHn6v9M6HOqj9inxpFDwtr1Np352Lbj22W2mNmcwBPHX2b5i3N3LblhrOnzAqPsSlqBZIvsmfBUFso/BlbJqwGFNh1/EU5tdlCC4s0h13ernnYG3d7xTcWxxS2Zd6WJGk/95bYPbxHqyM+B85OUXvC25SHNXMoNcVtMNgmyy3U5vA98qXcLB4dmk5t/ttYJKz06MwO4xxKHH0jlkXOsuaQuLtvUevv24/YFjnmzDKbMzjs+r7WtFPzo3meXeAtP0BDmrvRo/YvS5ZbcW26xud2EsmDxEo/en+hcjKN39PQzvtF13kssXktVNSHwkrkrfz8H/49/AV0cOLr', '160'],
    [322, 115, 88, 38, 'eNq11TFo1FAYAOC/lbbqlBcc7NXh7iIuKpS+0q3loBmc5GitOggOYjsqDg2dXAUHdSkUKXbpUjgqrlUOabdLEXUSzRUsCIK+LFaU5i7+7393eS/XWFukPze8P//33v1JXhKAIwybDxVo0O26V29PT10ZsloVxooOLxaYyk95M3OvhPj+BOW1ShhTiI+3ZNW+tFmvCyz6tXvSXlDV+BfA+VhH8wXOXQyTvDGPky+2ksiCy4aVc/vMPL6rbaPD7gIMpOwSQE7bHHYmRIwNKntG9vLJ92u+7OWtPCHPmwvJdhWLeNbuOB/Zop7kul8Yhn0DR5/VlelaJZuEzNGeRPGODuTSNjIsqLk59c8dtooWDmEPsW5nv5ifSOyAYd+0LHNcjuHIPE9Wn9t2yh57uFaXV1cE8sLm4XiymmmrtI65H9p2O6tfrKXuceNvdjXDWge3kbI/CPTrfkHb6GUQBPVAiA3Yxw7CGB5Zp73CHG6p/ausntW2o2qXJvH/9hmOS2QfZ9q+TLv0T/sosc8zbS+OdvbY1x12J7E/DVsm+3V2xvO8B7PTk8r+thjWTxvr3k+svseDZJtrtZWFhYrR7529FnvqTeXtHm5SbSxVK0NPpkXVLNG7Q+/fEnRXzQPvW7Y/EB8s6NkSYVNQhHGUBzhX0fRbuf0w2g6W4CwfHuccf8Pu1AS9j68/9TfxmfL95cIB3uPMdniBsaP8VPwBYgvNMA==', '120'],
    [217, 201, 68, 37, 'eNqtlM9LAlEQx99uUddF6VBdbL0mFNaxEFTqYkSUEUR4cY8hBOUtoYN2yv6Big5RFulRMhL6A/QS3dRLdAhdb0H+2G3eD3ffrnrzXXbmy2dn5r158xAayXIEwifHys62f44JgmMpGA34ZeYLa286XVr9TAJB3H2qEldt5BcxMd3UzfUJwj7n1yMgrHCCri0gscwL30Ac8oK+icQa7/8BcQrfRqVRqVRwuhgl7h8zmdcSGC1G3DpkWXZfEEKALB0X3sJUjRIHREeGhYkW8UVGbIAeIQq1cKUdqUe02Z92okuIMY6IGQSrgxLNQUTCRnQYcWlUmrBlwYQH9J9UKpmMF+mJ9RETfF/aEsnCEWBZ+vAFBwWhuq7ebjE7zvfhdxAxg1taVVWV9NaHhKxBsHy40g/Z6w2Er8BKkxiahcD344bsllpmFqGP8FAi24vRI1btRNFO4Bg5Wxa4jLgOxppEX5ZhhFlp1iTeiRAaQuA/Oy+ZQqFQM+s4wvd2uUwrmrdMQ44QMG8qPWVMzNoIlLWMGGSZtBBphK55n3T/mRcgaMg+lci5V1XJLdIad3jWxfWSkSPvYw+IO6goStR4P5zBcPw885BUtqTRvFDoH27EbLg=', '80'],
    [131, 315, 66, 37, 'eNpjYKAGEBRUNlYSFEQSYRREcBmFq8/efffu7d07p5cpgAXUV+/ec/funV3tZWC+5L3/cPBmMgMDU897OP91M1CB338k8NeAgQONzxCPLPA/gIEThV/AwBCHpgOk4N87IHiPpOBYWEV7eUdHR3syA1jBYSUlRSXlaIgCkBsakHwIUrAAzgrAVMAF5E+AsxKwmwBRIIVdAQdcgSR2BexwN0AV2AGpRaCwF8CmAOgLW1CQ7jlz5sypmaWGAhArNsBdA1UAA+9uCiApgJpghxK0CUgKpLApaAC7AcUEkC/+3b17FxL4ExjY4Ao4ECYcURQSUlKuw6IAGCK6cG/ZggVQrViArEAXTYEEugkQFsiKA8hW2MLDHl0BO8IEdAUHwXw2hBsWoim4COazvocreBkaFpoWNg9sFiuQfALOHxoIExBgAQMLUN/flTNnzlx9DpuCDWAFyBoYpNFMYEVXwIYs8C+Agek+auQxMHjshSt5MwXI9zyHyEc7wMmM0a2iY9aqlTM7yhzB3hPOXAVKYadXrQjEWWIglw8UAwDbpzY4', '60'],
    [177, 433, 68, 37, 'eNq11L1Lw0AUAPBLqVY7JVt16gcIfgwFcXK0gougzg6CICod+h90chbHutTR1kEdFaE4iheL4iDYtFBFt2ToRyrYxnt3l+YSEnDQN13vfnn33vUShP4tJIWEe2qlcFYql0tpWJ06vsFY1bT70215CGKGReOEjLN8TGJwl7bFIZ+6QCjUsIS45GDECBKPXKzCD1C3TAywitW6TiaaDIThsZdN9ggIE1pJLjSGYhaKWp90crRYy1VbSEWy1kPRYBFjRUedXTxCgla/41Q8+Qra6jOioukr5qDONUdUvSJ0TlZMMhhnAubbLjFjH26gyPNN0JifeGPbWqbMBelFqnjEKKTIIS7gj3JEhdYcIfNfMnJyIFJ5ZyjaTHwmZHLvoOR3l2AVwZH3Nbh1dRhdx0F0RTFhuWPLN4cYObdoCRdQzNEVK0VZrNYwxjX8AH2/xlFRFDSbrLCYJuIjQe99j4pQxbY84OzIEUKO/kEms7yza3hExBFOmKKAM23/SuRF0RFF2KB3HS3WHTA4cr3/e4UCffdT+6qmG7qua1cbQZ8PRUllluaTyl99jn4AoAAZCQ==', '40'],
    [259, 534, 66, 37, 'eNpjYKAcMBoKCikbGxspCsJFBAWFlAQFYFzhrrP33gHB2zs7g8ACqnvOnLn79u7p3buKQYqY9/2Hg3+LgQLR7xH87UAVHP+RwG8BBubzSPx/ExgYtJEV/DNgYEfm/3/MwGCNIuDAIIHC/8rAILrmzJkzu4Hu2nUfruBPamhaWsVaIOsLyFMCgoIgnwnWAwUCwFZ8BftGAmIFAuQDBRLACr6A+WxwFoaCb2A+wiw8Cr6hKwjAYwIjxJFsmAoEVdLLy8tT0/djMQHoSMaeu4jAx3DDF7S4+F+AaYU0mgLW92i+0EGW/2MAVvAdHlBQBb/LykLLK2Z0tANTDEjBD7iCrxAFyCHO+h/ZhCeQ9HAJWQGKFVBHXkRSwAJXAFUqha7gPwEFrCgKgM6VRHMDwgoWhILnSkpKysZAZAQR/glWIApRqgUKIGC+eQ8k3r8NACv4NyM1LK2i5z/YBC2UoF4AVoAAPwkpAFphhaJgAgPzfrSMI46s458DA7PFXgT/dQAwwWR2tpeXp6VXzGyvmFkC5DMIVe25exeY2++eWW6Iq8gQAvpbUVCQgSoAAPs/MtE=', '20'],
    [371, 560, 42, 47, 'eNpjYCANCCq7hoampRgJwAQYTbt2n333HwTe3dm9whEsmPP+PzJ4uw2onBVVDAgaGBik0MX+P2ZgsMEQ/AoTfPfu7jsggAnqgOhfzsZKRsYurjUgzjeo4Feo8ySggmDtX9AEdZAFJaGC2siCWjgFv6Npxy34A4egNrI7sQpqkib4Eyr4DdmbWAV/IXyGohLmCTAQh6qUokDwJ8JnYMAOFbRCFmSDascqqIlNUBJZEJywfiE8AQYs75G0/zFkEBQUEBS0QBb8f+cMCNx9j2wRCoCFEgr4CbUdBQDDUfQ+uuBGYOaIuoci9O+1ASjLKEfuvQfNDe/u3pmiCHWzkLJbReeqlTPbnJQEUXMdoyAD6QAA8ubzPg==', '0'],
    [416, 577, 66, 34, 'eNq1lD1PAkEQhucOCZZHNAJWR2JBqCAYEzoSKpTCWCqFiQUNhVpTnDQm0vgRTTTXaEIMgQaNicEtEeRufpQzcweiJkejW2z2dp9535nZzQH814jdzAEqrhkM1HEukAkGarPAUtEAWMt6H9p61gf0nLisHGx0sWWUlHtEp9XsLvKCLIpNfDUlXYXontI0NiGMfUR0TAY6tHoWLWzbtL5VaMEisXcKTxhAp4Njg4FRMoX4Es3jE8QRj6ObOOBtZ2fZ5kwrFBhSuE3yA0hwTJinOj4AbNE2AQXQlWvAAr6TAgVrHFjHQ4A07ns91dQYICRAT9IqEEDBqwI4BmjdEQFqABE858LosMZAQgAK1rpDTyFCCQGU6ZCdfwFDiM0AGQYokRpb2GLBwMRCgLgAnKQHjAjoSZsLpDJVcA3fQgApk2J8C8sH7Cng8IV8wKzCbA4RxMvoHsuUvSoIqH/1QQCXbtGCSZnWREEsuA9vdLF8hwKkGUhdU96lKwD9rEFAq6n6DdrJPxIVa397mBrQe7jQcvLkNIPn5M+nmpBGBYz4fOA+GIjMA/Rq5u//A580EuIf', 'mph'],
];
/** The right gauge's 100 (left of the flat top's start) and the OFF under its 0 (BMW shows it with the engine off), same source. */
const EXTRA = [
    [1182, 70, 90, 37, 'eNq1lb9Lw1AQx09Lk6ZTsilOpjgq4q/BSari4OJUXDrqbgfjn2BxcFREcBQq0r0FxVGsChEXsRU06mLTxaZWbePLe+nLS9IUK3jLu3zvw/XeN+QK8N/RQxNpUJIkpyDJKAapIsmTysZeygKn0kf5AoqL3E4c14a2Loso7gv5w7gI0LtVKFZM06yjfNFK7HhbQ+y0Rxiw828RQg8mEypA6JoVbgGG7bQhQpgtmU8AvEuoAYw4nX1wJAhGnTl0NC8ymXzuxIGbuTxSrlBmAPRb13XgF+xRH8reCfwhWjb1ERgkSY6d4jF40g+FNVAVQCAHCo5mANsemHM6EyTSDSww8MFvYMOGsxiOdB6jE1xlERY+aA8L5FUEwo/4mXfGMKjAXPCLhTvOHAALQdb5YA0gSpHoX+Eshvl2sOEbg/jMdQOHg8cQiMCMwbl8tmGNzuyHVWqrxvZjYeTGJ7mgSmtP5HjGwoDbuk/y46+zckyWkw5cH0MbaTzpg/H3qZfLRbx1bNgslvSSXnG7Ufd++S2YhuaC3TvlzAurzhg1cC+Zxgyyu8IKSzac1M0btB2Wj1vV5p21VWFhnwrnqdYS7h2fH8XLeSKxrijKytysaG/riUR6d1NZXYmL//r38AOB4OgI', '100'],
    [1724, 368, 58, 30, 'eNqFk01IVFEUx884r2x5p6iFtnhaZMs32KpVMy4EoWBCooIWCkW70ZkK2iRKLlwJfoDjZiACgyAp7MOGCpJ0YwgV4cKHu8qF87bp+/h7zn1vZnyQeeFyP3733HP+555LdEhLtLe31RepdDhEy5MfqlV7ShF1z1YqldXHZ++WZp+vvi8IM9bAzetXyU2ZYOujHrBuMrwVzlesI9HmWjgu811yfoO7mzEcIKj6hXHN3BwbHuOL0ucc+H18bKX3Qi8NwXt2+1pGXJ4GXhE9AiaaNjEhYebx24xivYJgkKgVWGL4RHby+KUimEfQR9Rch0osa3AcPrvmSJeSDpazZ9LscyebSmk+D/cSi3XwnWFQtdcVR7tt22+tEHJgDH6IFBaTKYdS2Bl9gpfTUCy5+Vaocyu0FMhW3+Ra2/7CPtl+e4RikPvrzi6ToXu/M3ymMueG6CjwmeHwiSwx/FuTUkZQaMBTRYE7Zl2nwOYIdhQkLbtWI32TOn0vGY7c0NDNRLAF+KkSQwgGGD4dy8Uge/Pv3XTgWSzlzYwZgwl++ICV/VFNDt7NKQnIu1ort8s6If4gGcDitA6xAZMvJCMLOhFz/RrupuuVajwslYoiu2fxgWi4+HXhX9V9/I65v6DjzRhVB/+L88X/fJrrufh6D2+RT5k=', 'OFF'],
];
// BMW's ink (Dec 31, Aref: "yours just looks white"; measured on his photo of 00:10 UTC, where a number is half BMW's, half ours): a slightly warm gray,
// even within a number; the 0, beside the resting needle, is lit brighter. Its strokes are ~0.4 px thinner than our trace of a photo.
const INK = 215, LIT = 236, LABEL = 205;
/** An ink level as red, green, blue. */
const tint = (c) => [Math.min(255, c + 2), Math.max(0, c - 2), Math.min(255, c + 3)];
let list = null, left = null, extra = null;
/** [{ x, y, w, h, a: a byte a pixel, 0..15 }] */
function numbers() {
    if (!list) list = NUMS.map((n, k) => { const b = zlib.inflateSync(Buffer.from(n[4], 'base64')), a = new Uint8Array(n[2] * n[3]); for (let i = 0; i < b.length; i++) { a[i * 2] = b[i] >> 4; a[i * 2 + 1] = b[i] & 15; } return { thin: k < 5, ink: k === 4 ? LIT : k === 5 ? LABEL : INK, x: n[0], y: n[1], w: n[2], h: n[3], a: a }; });
    return list;
}
const unpack = (n) => { const b = zlib.inflateSync(Buffer.from(n[4], 'base64')), a = new Uint8Array(n[2] * n[3]); for (let i = 0; i < b.length; i++) { a[i * 2] = b[i] >> 4; a[i * 2 + 1] = b[i] & 15; } return { x: n[0], y: n[1], w: n[2], h: n[3], a: a }; };
/** The 100 and the OFF of the right gauge: [{ x, y, w, h, a, name }] */
function extraNumbers() {
    if (!extra) extra = EXTRA.map((n) => Object.assign(unpack(n), { name: n[5] }));
    return extra;
}
/** The left gauge's numbers and the "mph": [{ x, y, w, h, a, name }] */
function leftNumbers() {
    if (!left) left = LEFT.map((n) => Object.assign(unpack(n), { name: n[5] }));
    return left;
}
/** The insides of a number's closed shapes (the hole of a 0, a 4, a 6): BMW shades them dark. n's pixels, 1 inside. */
function insides(n) {
    if (n.in) return n.in;
    const out = new Uint8Array(n.w * n.h), todo = [];
    const go = (x, y) => { if (x < 0 || y < 0 || x >= n.w || y >= n.h) return; const i = y * n.w + x; if (out[i] || n.a[i] > 7) return; out[i] = 1; todo.push(i); };
    for (let x = 0; x < n.w; x++) { go(x, 0); go(x, n.h - 1); }
    for (let y = 0; y < n.h; y++) { go(0, y); go(n.w - 1, y); }
    while (todo.length) { const i = todo.pop(), x = i % n.w, y = (i - x) / n.w; go(x + 1, y); go(x - 1, y); go(x, y + 1); go(x, y - 1); }
    n.in = new Float32Array(n.w * n.h);
    for (let i = 0; i < out.length; i++) n.in[i] = out[i] ? 0 : 1;      // (the number itself too: no light line between them)
    return n.in;
}
/**
 * BMW's shadow round a number (Dec 31, Aref: "the numbers and then a slight backdrop under them that fades into the background"; measured on
 * his photo of the bare gauge): nearly black against the strokes, ~2 px, then melting away, gone 12 px out. How dark (0..1), d px from the strokes.
 */
const SHADOW_R = 12;
const shadowAt = (d) => (d >= SHADOW_R ? 0 : Math.min(0.88, 0.8 * Math.exp(-Math.pow(d / 3.6, 1.5)) + 0.13 * Math.pow(1 - d / SHADOW_R, 2)));
const solid = (n, v) => (n.thin ? Math.max(0, Math.min(1, (v - 0.45) / 0.5)) : v);
/** n's shadow, on its own pixels and SHADOW_R more each way: { w, h, a (0..1) }. Two sweeps of a distance map; kept. */
function shadowOf(n) {
    if (n.sh) return n.sh;
    const R = SHADOW_R, w = n.w + 2 * R, h = n.h + 2 * R, d = new Float32Array(w * h).fill(99), q = Math.SQRT2;
    for (let y = 0; y < n.h; y++) for (let x = 0; x < n.w; x++) { const c = solid(n, n.a[y * n.w + x] / 15); if (c > 0) d[(y + R) * w + x + R] = 1 - c; }
    const near = (i, j, k) => { if (d[j] + k < d[i]) d[i] = d[j] + k; };
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; near(i, i - 1, 1); near(i, i - w, 1); near(i, i - w - 1, q); near(i, i - w + 1, q); }
    for (let y = h - 2; y > 0; y--) for (let x = w - 2; x > 0; x--) { const i = y * w + x; near(i, i + 1, 1); near(i, i + w, 1); near(i, i + w + 1, q); near(i, i + w - 1, q); }
    const a = new Float32Array(d.length); for (let i = 0; i < d.length; i++) a[i] = shadowAt(d[i]);
    return (n.sh = { w: w, h: h, a: a, d: d });
}
/** The numbers over a W x H picture of the box (x0, y0, bw, bh in cluster px): the number, its shadow (shadowOf), and its insides, 0..1 a pixel. In steps (it yields every few rows). */
function* over(W, H, x0, y0, bw, bh, only) {
    const ink = new Uint8Array(W * H), num = new Float32Array(W * H), edge = new Float32Array(W * H), dark = new Float32Array(W * H), kx = W / bw, ky = H / bh;
    for (const n of only || numbers()) {
        const I = insides(n), S = shadowOf(n), R = SHADOW_R, sh = (x, y) => (x < -R || y < -R || x >= n.w + R || y >= n.h + R ? 0 : S.a[(y + R) * S.w + x + R]), ins = (x, y) => (x < 0 || y < 0 || x >= n.w || y >= n.h ? 0 : I[y * n.w + x]);
        const at = (x, y) => (x < 0 || y < 0 || x >= n.w || y >= n.h ? 0 : n.a[y * n.w + x] / 15);
        for (let y = Math.max(0, Math.floor((n.y - y0 - R) * ky)); y < Math.min(H, (n.y + n.h - y0 + R) * ky); y++) { if (y % 6 === 0) yield; for (let x = Math.max(0, Math.floor((n.x - x0 - R) * kx)); x < Math.min(W, (n.x + n.w - x0 + R) * kx); x++) {
            const fx = x0 + (x + 0.5) / kx - n.x - 0.5, fy = y0 + (y + 0.5) / ky - n.y - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), wx = fx - ix, wy = fy - iy, o = y * W + x;
            let v = (at(ix, iy) * (1 - wx) + at(ix + 1, iy) * wx) * (1 - wy) + (at(ix, iy + 1) * (1 - wx) + at(ix + 1, iy + 1) * wx) * wy;
            v = solid(n, v);
            if (v > num[o]) { num[o] = v; ink[o] = n.ink || INK; }
            dark[o] = Math.max(dark[o], (ins(ix, iy) * (1 - wx) + ins(ix + 1, iy) * wx) * (1 - wy) + (ins(ix, iy + 1) * (1 - wx) + ins(ix + 1, iy + 1) * wx) * wy);
            edge[o] = Math.max(edge[o], (sh(ix, iy) * (1 - wx) + sh(ix + 1, iy) * wx) * (1 - wy) + (sh(ix, iy + 1) * (1 - wx) + sh(ix + 1, iy + 1) * wx) * wy);
        } }
    }
    return { num: num, edge: edge, dark: dark, ink: ink };
}
module.exports = { numbers, leftNumbers, extraNumbers, over, insides, shadowOf, distanceOf: shadowOf, SHADOW_R, shadowAt, INK, LIT, LABEL, tint };
