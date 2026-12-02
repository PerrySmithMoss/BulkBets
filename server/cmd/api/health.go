package main

import (
	"context"
	"net/http"
	"regexp"
	"time"
)

var (
	appRevision string
	releaseSHA  = regexp.MustCompile(`^[a-f0-9]{40}$`)
)

func (app *application) healthCheckHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if releaseSHA.MatchString(appRevision) {
		w.Header().Set("X-App-Revision", appRevision)
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if app.ping != nil {
		if err := app.ping(ctx); err != nil {
			writeJSONError(w, 503, "Database unavailable")
			return
		}
	}
	w.Write([]byte("A-OK!"))
}
