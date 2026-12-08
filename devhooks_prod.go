//go:build !pdftk_dev

package main

// Production stubs for the dev/test hooks in devhooks.go. Nothing here reads the
// environment, or writes files; the Dev binding keeps the same
// method set so the generated frontend bindings are identical in both builds.

import (
	"context"
	"net/http"

	"pdftoolkit/internal/qpdf"
)

const profileSuffix = ""

func devMark(string)                        {}
func devCountRequest(*http.Request)         {}
func devEnv(string) string                  { return "" }
func locateQpdf() (string, error)           { return qpdf.Locate() }
func devPick(string, string) (string, bool) { return "", false }

type Dev struct {
	ctx context.Context
	app *App
}

type DevConfig struct {
	Enabled bool     `json:"enabled"`
	Files   []string `json:"files"`
	Bench   string   `json:"bench"`
}

func (d *Dev) Config() DevConfig             { return DevConfig{Files: []string{}} }
func (d *Dev) GoMem() map[string]uint64      { return nil }
func (d *Dev) Report(string, map[string]any) {}
