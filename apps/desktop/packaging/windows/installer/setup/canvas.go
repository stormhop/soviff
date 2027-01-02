package setup

import (
	"bytes"
	"embed"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
	"strings"

	xdraw "golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"
	"golang.org/x/image/vector"
	"golang.org/x/image/webp"
)

//go:embed art/*
var artwork embed.FS

type palette struct {
	bg, text, secondary, muted, divider, field, border, hover, accent, active, success, danger uint32
}

var light = palette{0xfbfaf8, 0x1e1b18, 0x57514a, 0x736c63, 0xe4dfd7, 0xf3f0ea, 0xd9d3c9, 0xece8e1, 0x246b59, 0x1b5748, 0x246b59, 0xb93a2b}
var dark = palette{0x1e1d1b, 0xece8e1, 0xaaa398, 0xaaa398, 0x34322e, 0x171614, 0x403d38, 0x2a2825, 0x2f7d69, 0x276b59, 0x6ac7ad, 0xf0826f}

type style int

const (
	regular style = iota
	buttonText
	heading
	display
	cyrillic
)

type canvas struct {
	*image.RGBA
	scale      float64
	sky        *image.RGBA
	ibexFrames [10]*image.RGBA
	faces      map[style]font.Face
	palette
}

func asset(name string) []byte {
	data, err := artwork.ReadFile("art/" + name)
	if err != nil {
		panic(err)
	}
	return data
}

func newCanvas(dpi int) *canvas {
	c := &canvas{scale: float64(dpi) / 96, faces: make(map[style]font.Face)}
	c.RGBA = image.NewRGBA(c.area(0, 0, width, height))
	sky, err := webp.Decode(bytes.NewReader(asset("night.webp")))
	if err != nil {
		panic(err)
	}
	c.sky = image.NewRGBA(c.area(0, 0, width, banner))
	xdraw.CatmullRom.Scale(c.sky, c.area(0, 0, width, banner), sky, sky.Bounds(), draw.Src, nil)
	strip, err := png.Decode(bytes.NewReader(asset("ibex.png")))
	if err != nil {
		panic(err)
	}
	for i := range c.ibexFrames {
		ibex := image.NewRGBA(c.area(0, 0, ibexSize, ibexSize))
		xdraw.CatmullRom.Scale(ibex, ibex.Bounds(), strip, image.Rect(i*240, 0, (i+1)*240, 240), draw.Src, nil)
		c.ibexFrames[i] = ibex
	}
	for _, spec := range []struct {
		key  style
		size float64
		file string
	}{
		{regular, 13, "plex-latin-400.ttf"},
		{cyrillic, 13, "plex-cyrillic-400.ttf"},
		{buttonText, 13, "plex-latin-500.ttf"},
		{heading, 14, "plex-latin-500.ttf"},
		{display, 29, "plex-latin-600.ttf"},
	} {
		f, err := opentype.Parse(asset(spec.file))
		if err != nil {
			panic(err)
		}
		face, err := opentype.NewFace(f, &opentype.FaceOptions{Size: spec.size, DPI: 72 * c.scale, Hinting: font.HintingNone})
		if err != nil {
			panic(err)
		}
		c.faces[spec.key] = face
	}
	return c
}

func (c *canvas) px(v int) int { return int(math.Round(float64(v) * c.scale)) }
func (c *canvas) area(x, y, w, h int) image.Rectangle {
	return image.Rect(c.px(x), c.px(y), c.px(x+w), c.px(y+h))
}

func ink(v uint32) *image.Uniform {
	return image.NewUniform(color.RGBA{R: byte(v >> 16), G: byte(v >> 8), B: byte(v), A: 255})
}

func (c *canvas) box(x, y, w, h, r int, col uint32) {
	if w < 1 || h < 1 {
		return
	}
	rect := c.area(x, y, w, h)
	if r <= 0 {
		draw.Draw(c.RGBA, rect, ink(col), image.Point{}, draw.Src)
		return
	}
	a, b := float32(rect.Dx()), float32(rect.Dy())
	rad := min(float32(float64(r)*c.scale), a/2, b/2)
	k := rad * 0.447715
	z := vector.NewRasterizer(rect.Dx(), rect.Dy())
	z.MoveTo(rad, 0)
	z.LineTo(a-rad, 0)
	z.CubeTo(a-k, 0, a, k, a, rad)
	z.LineTo(a, b-rad)
	z.CubeTo(a, b-k, a-k, b, a-rad, b)
	z.LineTo(rad, b)
	z.CubeTo(k, b, 0, b-k, 0, b-rad)
	z.LineTo(0, rad)
	z.CubeTo(0, k, k, 0, rad, 0)
	z.ClosePath()
	z.Draw(c.RGBA, rect, ink(col), image.Point{})
}

func (c *canvas) line(col uint32, thickness float64, points ...float64) {
	for i := 2; i < len(points); i += 2 {
		x, y, u, v := points[i-2], points[i-1], points[i], points[i+1]
		l := math.Hypot(u-x, v-y)
		if l == 0 {
			continue
		}
		dx, dy := (y-v)*thickness/(2*l), (u-x)*thickness/(2*l)
		rect := image.Rect(c.px(int(min(x, u))-2), c.px(int(min(y, v))-2), c.px(int(max(x, u))+3), c.px(int(max(y, v))+3))
		p := func(x, y float64) (float32, float32) {
			return float32(x*c.scale) - float32(rect.Min.X), float32(y*c.scale) - float32(rect.Min.Y)
		}
		z := vector.NewRasterizer(rect.Dx(), rect.Dy())
		z.MoveTo(p(x+dx, y+dy))
		z.LineTo(p(u+dx, v+dy))
		z.LineTo(p(u-dx, v-dy))
		z.LineTo(p(x-dx, y-dy))
		z.ClosePath()
		z.Draw(c.RGBA, rect, ink(col), image.Point{})
	}
}

func (c *canvas) face(key style, r rune) font.Face {
	if key == regular && r >= 0x400 && r <= 0x52f {
		return c.faces[cyrillic]
	}
	return c.faces[key]
}

func (c *canvas) write(x fixed.Int26_6, y int, key style, text string, col uint32, paint bool) fixed.Int26_6 {
	d := font.Drawer{Dst: c.RGBA, Src: ink(col), Dot: fixed.Point26_6{X: x, Y: fixed.I(c.px(y))}}
	var last rune
	for _, r := range text {
		f := c.face(key, r)
		if f == d.Face {
			d.Dot.X += f.Kern(last, r)
		}
		if key == display {
			d.Dot.X -= fixed.Int26_6(math.Round(0.8 * 64 * c.scale))
		}
		d.Face = f
		if paint {
			d.DrawString(string(r))
		} else {
			advance, _ := f.GlyphAdvance(r)
			d.Dot.X += advance
		}
		last = r
	}
	return d.Dot.X
}

func (c *canvas) measure(key style, text string) fixed.Int26_6 {
	return c.write(0, 0, key, text, 0, false)
}
func (c *canvas) label(x, y int, key style, text string, col uint32) {
	c.write(fixed.I(c.px(x)), y, key, text, col, true)
}
func (c *canvas) fit(s string, w int) string {
	maxWidth := fixed.I(c.px(w))
	if c.measure(regular, s) <= maxWidth {
		return s
	}
	r := []rune(s)
	low, high := 0, len(r)
	trim := func(n int) string { return string(r[:n/3]) + "…" + string(r[len(r)-(n-n/3):]) }
	for low+1 < high {
		mid := (low + high) / 2
		if c.measure(regular, trim(mid)) <= maxWidth {
			low = mid
		} else {
			high = mid
		}
	}
	return trim(low)
}

func (c *canvas) wrapped(s string, x, y, w int) {
	line := ""
	for _, word := range strings.Fields(s) {
		if c.measure(regular, line+" "+word) > fixed.I(c.px(w)) {
			c.label(x, y, regular, line, c.secondary)
			line = ""
			y += 20
		}
		if line != "" {
			line += " "
		}
		line += word
	}
	c.label(x, y, regular, line, c.secondary)
}
