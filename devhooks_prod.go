//go:build !pdftk_dev

package main

// Production stubs for the dev/test hooks in devhooks.go. Nothing here reads the
// environment, writes files or exposes file contents; the Dev binding keeps the same
// method set so the generated frontend bindings are identical in both builds.

import (
	"context"
	"errors"
	"net/http"
)

const profileSuffix = ""

func devMark(string)                {}
func devCountRequest(*http.Request) {}
func devEnv(string) string          { return "" }

type Dev struct {
	ctx context.Context
	app *App
}

type DevConfig struct {
	Enabled bool     `json:"enabled"`
	Files   []string `json:"files"`
	Bench   string   `json:"bench"`
}

func (d *Dev) Config() DevConfig                 { return DevConfig{Files: []string{}} }
func (d *Dev) GoMem() map[string]uint64          { return nil }
func (d *Dev) Report(string, map[string]any)     {}
func (d *Dev) ReadBase64(string) (string, error) { return "", errors.New("dev build only") }
