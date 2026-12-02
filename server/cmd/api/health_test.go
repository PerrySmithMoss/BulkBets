package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHealthIdentifiesTheRunningImage(t *testing.T) {
	oldRevision := appRevision
	t.Cleanup(func() { appRevision = oldRevision })
	appRevision = strings.Repeat("a", 40)

	response := httptest.NewRecorder()
	app := &application{}
	app.healthCheckHandler(response, httptest.NewRequest(http.MethodGet, "/api/v1/health", nil))
	if response.Code != http.StatusOK || response.Body.String() != "A-OK!" {
		t.Fatalf("healthy response: %d %q", response.Code, response.Body.String())
	}
	if response.Header().Get("X-App-Revision") != appRevision || response.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("healthy response did not identify the running image")
	}

	appRevision = "unrecognized"
	app.ping = func(context.Context) error { return errors.New("fixture database unavailable") }
	response = httptest.NewRecorder()
	app.healthCheckHandler(response, httptest.NewRequest(http.MethodGet, "/api/v1/health", nil))
	if response.Code != http.StatusServiceUnavailable || response.Header().Get("X-App-Revision") != "" {
		t.Fatal("failed readiness or invalid revision was treated as healthy")
	}
}
