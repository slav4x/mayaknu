package main

import (
	"bytes"
	"encoding/json"
	"slices"
	"strings"

	"golang.org/x/net/html"
)

type seoBlock struct {
	Types       []string `json:"types"`
	Issues      []string `json:"issues"`
	ErrorOffset int64    `json:"errorOffset"`
}

func addType(types *[]string, raw string) {
	if len(*types) >= 32 {
		return
	}
	raw, _, _ = strings.Cut(raw, "?")
	raw, _, _ = strings.Cut(raw, "#")
	value := seoText(raw)
	if value != "" && !slices.Contains(*types, value) {
		*types = append(*types, value)
	}
}

func (r *seoReport) microdata(t html.Token) {
	for _, attr := range t.Attr {
		if attr.Key != "itemscope" {
			continue
		}
		r.MicrodataCount++
		raw := seoAttr(t, "itemtype")
		if raw == "" {
			r.MicrodataUntyped++
		}
		for typ := range strings.FieldsSeq(raw) {
			addType(&r.MicrodataTypes, typ)
		}
		return
	}
}

func (b *seoBlock) issue(message string) {
	if !slices.Contains(b.Issues, message) {
		b.Issues = append(b.Issues, message)
	}
}

func (r *seoReport) jsonLD(raw []byte) {
	r.JSONLDCount++
	block := &seoBlock{Types: []string{}, Issues: []string{}}
	if !json.Valid(raw) {
		r.JSONLDErrors++
		var ignored json.RawMessage
		if e, ok := json.Unmarshal(raw, &ignored).(*json.SyntaxError); ok {
			block.ErrorOffset = max(1, e.Offset)
		}
		block.issue("Ошибка синтаксиса JSON. Проверьте кавычки, запятые и скобки.")
	} else {
		block.inspect(raw, &r.JSONLDTypes)
	}
	if len(r.JSONLDBlocks) < 32 {
		r.JSONLDBlocks = append(r.JSONLDBlocks, *block)
	}
}

// The input has passed json.Valid. Walk tokens without retaining a second
// object tree or returning any content from the markup except type names.
func (b *seoBlock) inspect(raw []byte, types *[]string) {
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	var contextFound, schemaFound bool
	var visit func(key string, inContext bool)
	visit = func(key string, inContext bool) {
		tok, _ := d.Token()
		if inContext {
			if s, ok := tok.(string); ok {
				switch strings.TrimSuffix(strings.ToLower(s), "/") {
				case "https://schema.org", "http://schema.org":
					schemaFound = true
				}
			}
		} else {
			switch key {
			case "@type":
				if s, ok := tok.(string); ok && strings.TrimSpace(s) != "" {
					addType(&b.Types, s)
					addType(types, s)
				} else if tok != json.Delim('[') || !d.More() {
					b.issue("В @type нужна строка или непустой список строк.")
				}
			case "@graph", "":
				if tok != json.Delim('[') && tok != json.Delim('{') {
					b.issue("На верхнем уровне и в @graph ожидается объект или список объектов.")
				} else if tok == json.Delim('[') && !d.More() {
					b.issue("Список объектов пуст.")
				}
			}
		}
		switch tok {
		case json.Delim('{'):
			for d.More() {
				field, _ := d.Token()
				name := field.(string)
				if name == "@context" {
					contextFound = true
				}
				visit(name, inContext || name == "@context")
			}
			d.Token()
		case json.Delim('['):
			for d.More() {
				visit(key, inContext)
			}
			d.Token()
		}
	}
	visit("", false)
	if !contextFound {
		b.issue("Нет @context. Проверьте, как задан словарь Schema.org.")
	} else if !schemaFound {
		b.issue("В @context не найден адрес словаря Schema.org.")
	}
	if len(b.Types) == 0 {
		b.issue("Не найден тип объекта @type.")
	}
	slices.Sort(b.Types)
}
