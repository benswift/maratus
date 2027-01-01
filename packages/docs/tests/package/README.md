# Shapes

Areas of shapes. <script>alert("the readme")</script>

[The guide](docs/guide.md#setup-1), [a note](docs/deep/note.md), [a module](src/shapes.cinch),
[a line in it](src/shapes.cinch#L20), [a private one](src/shapes/hidden.cinch),
[the manifest](package.toml), [something that's gone](docs/gone.md), [out of here](../../secret.md) and
[a script](javascript:alert("a link")).

![A square](docs/square.png)
![A drawing](docs/drawing.svg)
![A secret](../../secret.png)

```cinch
import shapes (Shape, Square, area)

size: F64
size = area (Square 2.0)
```
