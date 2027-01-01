package remote

import (
	_ "embed"
	"net/http"
)

//go:embed pair.html
var html []byte

//go:embed pair.js
var script []byte

//go:embed pair.css
var style []byte

//go:embed stream.js
var streamScript []byte

//go:embed delta.js
var deltaScript []byte

//go:embed secure.js
var secureScript []byte

func servePage(w http.ResponseWriter, r *http.Request) {
	body, mime := html, "text/html"
	switch r.URL.Path {
	case "/secure.js":
		body, mime = secureScript, "text/javascript"
	case "/stream.js":
		body, mime = streamScript, "text/javascript"
	case "/delta.js":
		body, mime = deltaScript, "text/javascript"
	case "/pair.js":
		body, mime = script, "text/javascript"
	case "/pair.css":
		body, mime = style, "text/css"
	}
	w.Header().Set("Content-Type", mime+"; charset=utf-8")
	w.Write(body)
}
