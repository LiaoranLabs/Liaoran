# Liaoran logo geometry

<img src="liaoran-logo.svg" width="128" alt="Blue and gold Liaoran logo with a transparent star in the center">

The geometric redraw follows the two-color outline and transparent star of the
application mark. [Application logo](../../../logo.svg)

Open the interactive demo locally in a browser to inspect the construction,
straight-edge angles, proportions, and fillets. The demo can export the same SVG
as the JavaScript generator. [Browser demo](index.html)

Regenerate the SVG from the repository root with Node.js.

```sh
node docs/design/logo/draw-logo.js > docs/design/logo/liaoran-logo.svg
```

## Star geometry

Both stars share center O. In SVG coordinates, 0° points right and angles
increase clockwise. The five tip rays are spaced 72° apart. Each valley ray
lies 36° after a tip ray, and its radius is half the corresponding tip radius.

| Outer tip | Inner tip | Tip angle | Outer valley | Inner valley | Valley angle |
| --- | --- | ---: | --- | --- | ---: |
| A | A′ | −126° | V₁ | W₁ | −90° |
| B | B′ | −54° | V₂ | W₂ | −18° |
| C | C′ | 18° | V₃ | W₃ | 54° |
| D | D′ | 90° | V₄ | W₄ | 126° |
| E | E′ | 162° | V₅ | W₅ | 198° |

Let R be the outer tip radius and r the inner tip radius. For a ray at angle θ
and radius d, its point is `(Oₓ + d cos θ, Oᵧ + d sin θ)`. The drawing height of
709 SVG units gives `R = 709 / (1 + cos 36°)`, approximately 391.93 units.

## Shared color edges

The upper join S is V₁. The straight line from outer tip B to inner tip A′ must
pass through S at distance R/2 from O. The tips sit on opposite sides of the
O–S axis. Their horizontal distances from the axis are `R sin 36°` and
`r sin 36°`, while their projections along the axis are `R cos 36°` and
`r cos 36°`.

Linear interpolation places the crossing at
`2Rr cos 36° / (R + r)`. Setting this equal to R/2 gives
`r/R = 1 / (4 cos 36° − 1) = 1/√5`, approximately 44.72%. A regular
pentagon has a diagonal-to-side ratio of `2 cos 36° = φ`, so the
denominator is `2φ − 1 = √5`.

The same relationship puts the lower join T at V₃ on the straight line
from D′ to C. The colors share S → A′ at the top and D′ → T below.

- Blue **#006CB8** follows A′ → W₁ → B′ → W₂ → C′ → W₃ → D′ → T → C → V₂ → B → S → A′.
- Gold **#FFB800** follows D′ → W₄ → E′ → W₅ → A′ → S → A → V₅ → E → V₄ → D → T → D′.

Each W vertex represents the circular fillet between the two adjoining lines.

## Tangent fillets

At W₁, the horizontal distance to either adjacent inner tip is
`r sin 36°` and the rise is `r cos 36° − r/2`. Each edge makes an angle
`β = atan((cos 36° − 1/2) / sin 36°) ≈ 27.7323°` with the horizontal.
Traveling left to right changes the direction from +β to −β. The tangent
turn and the arc's central angle therefore have magnitude `2β ≈ 55.46°`.

If L is the length of an adjoining edge, each tangent point sits
`t = L/16` from the valley. Perpendiculars to the edges at the tangent
points meet at the circle center. The radius is `t / tan β`, about
13.84 units at the drawing scale. Each of the five inner valleys uses
the same construction.
