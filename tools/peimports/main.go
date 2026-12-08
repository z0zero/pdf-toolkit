// peimports: prints the DLLs each PE file imports (static import table).
package main

import (
	"debug/pe"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

func main() {
	for _, p := range os.Args[1:] {
		f, err := pe.Open(p)
		if err != nil {
			fmt.Println(p, err)
			continue
		}
		// debug/pe.ImportedLibraries is a stub; derive the DLL set from ImportedSymbols ("sym:dll").
		syms, _ := f.ImportedSymbols()
		seen := map[string]bool{}
		libs := []string{}
		for _, s := range syms {
			if i := strings.LastIndex(s, ":"); i >= 0 && !seen[strings.ToLower(s[i+1:])] {
				seen[strings.ToLower(s[i+1:])] = true
				libs = append(libs, s[i+1:])
			}
		}
		sort.Strings(libs)
		fmt.Printf("%-28s -> %v\n", filepath.Base(p), libs)
		f.Close()
	}
}
