package main

import (
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"log"
	"os"
)

type rect struct{ X, Y, Width, Height int }

func read(path string) (image.Image, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return png.Decode(f)
}
func write(path string, img image.Image) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	if err = png.Encode(f, img); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}
func compare(ref, shot image.Image, prefix string, zones map[string]rect) (map[string]float64, error) {
	size := shot.Bounds()
	source := ref.Bounds()
	overlay, mask := image.NewRGBA(size), image.NewGray(size)
	zones["screen"] = rect{0, 0, size.Dx(), size.Dy()}
	counts := map[string]int{}
	for name, r := range zones {
		if r.Width <= 0 || r.Height <= 0 || !image.Rect(r.X, r.Y, r.X+r.Width, r.Y+r.Height).In(size) {
			return nil, fmt.Errorf("zone %s outside screenshot: %+v", name, r)
		}
	}
	for y := 0; y < size.Dy(); y++ {
		for x := 0; x < size.Dx(); x++ {
			a := color.NRGBAModel.Convert(ref.At(x*source.Dx()/size.Dx(), y*source.Dy()/size.Dy())).(color.NRGBA)
			b := color.NRGBAModel.Convert(shot.At(x, y)).(color.NRGBA)
			overlay.SetRGBA(x, y, color.RGBA{uint8((int(a.R) + int(b.R)) / 2), uint8((int(a.G) + int(b.G)) / 2), uint8((int(a.B) + int(b.B)) / 2), 255})
			if a == b {
				continue
			}
			mask.SetGray(x, y, color.Gray{255})
			for name, r := range zones {
				if x >= r.X && x < r.X+r.Width && y >= r.Y && y < r.Y+r.Height {
					counts[name]++
				}
			}
		}
	}
	results := map[string]float64{}
	for name, r := range zones {
		results[name] = 100 * float64(counts[name]) / float64(r.Width*r.Height)
	}
	if err := write(prefix+"-overlay.png", overlay); err != nil {
		return nil, err
	}
	return results, write(prefix+"-diff.png", mask)
}
func main() {
	if len(os.Args) != 5 {
		log.Fatal("usage: paritydiff reference screenshot output-prefix zones-json")
	}
	reference, err := read(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	shot, err := read(os.Args[2])
	if err != nil {
		log.Fatal(err)
	}
	zones := map[string]rect{}
	if err = json.Unmarshal([]byte(os.Args[4]), &zones); err != nil || zones == nil {
		log.Fatal("invalid zones")
	}
	result, err := compare(reference, shot, os.Args[3], zones)
	if err != nil {
		log.Fatal(err)
	}
	json.NewEncoder(os.Stdout).Encode(result)
}
