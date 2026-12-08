//go:build windows && !pdftk_dev

package edge

func pdftkExtraArgs() string { return pdftkFixedArgs }
