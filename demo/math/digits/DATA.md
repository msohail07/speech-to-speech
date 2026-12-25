# Handwritten digit data

E. Alpaydin and C. Kaynak (1998). [Optical Recognition of Handwritten Digits](https://doi.org/10.24432/C50P49). UCI Machine Learning Repository. The dataset is licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).

The two files here are lossless byte encodings of the preprocessed CSV files in the [UCI archive](https://archive.ics.uci.edu/static/public/80/optical+recognition+of+handwritten+digits.zip). Each 65-byte row stores 64 ink counts in row-major order, followed by the digit label. Each ink count is the number of lit squares in a 4 × 4 block of the original normalized 32 × 32 bitmap. The counts range from 0 to 16. The browser divides only the inputs by 16.

| File | Original file | Rows | Role |
| --- | --- | ---: | --- |
| `development.bin` | `optdigits.tra` | 3,823 | 30 writers, split into 3,000 training and 823 validation rows |
| `test.bin` | `optdigits.tes` | 1,797 | 13 different writers, kept apart until final evaluation |

The authors describe the writer split in `optdigits.names`. The lab uses its own reproducible development split. In [network.js](network.js), `split` applies a Fisher–Yates shuffle with seed 174 before taking the first 3,000 rows for training. People can contribute to both development subsets. The test set preserves the original row order and writer separation. Resetting the course repeats the same split and cannot give a fresh independent estimate after seeing the test result.

## Repack or verify

Save the downloaded archive as `digits.zip` outside the repository. From this directory, run the following with Python 3, replacing the path to the archive.

```python
from pathlib import Path
from zipfile import ZipFile

with ZipFile("/path/to/digits.zip") as archive:
    for source, target in (("optdigits.tra", "development.bin"), ("optdigits.tes", "test.bin")):
        rows = archive.read(source).splitlines()
        values = [list(map(int, row.split(b","))) for row in rows]
        assert all(len(row) == 65 and 0 <= row[-1] <= 9
                   and all(0 <= n <= 16 for n in row[:-1]) for row in values)
        data = bytes(n for row in values for n in row)
        path = Path(target)
        if path.exists():
            assert path.read_bytes() == data
        else:
            path.write_bytes(data)
```

The lab has no runtime dependency on the UCI website. The opening example comes from training row 401 (zero-based, after shuffling). All exported classifiers include the source credit and a sample from the training split.
