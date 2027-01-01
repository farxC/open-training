package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
)

// readJSON decodes the request body into dst, rejecting unknown fields,
// trailing data and bodies over the route's limit. On failure it has already
// answered and returns false.
func readJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	return readBody(w, r, dst, true)
}

// readJSONLenient is readJSON for the bodies that reuse the app's export
// types (design §8): those grow with the app and carry parts the server does
// not mirror (fitImport, trainingPrograms), so unknown fields are ignored.
func readJSONLenient(w http.ResponseWriter, r *http.Request, dst any) bool {
	return readBody(w, r, dst, false)
}

func readBody(w http.ResponseWriter, r *http.Request, dst any, strict bool) bool {
	dec := json.NewDecoder(r.Body)
	if strict {
		dec.DisallowUnknownFields()
	}
	err := dec.Decode(dst)
	if err == nil {
		if _, err2 := dec.Token(); !errors.Is(err2, io.EOF) {
			err = errors.New("dados após o JSON")
			if isTooLarge(err2) {
				err = err2
			}
		}
	}
	if err == nil {
		return true
	}
	if isTooLarge(err) {
		writeError(w, http.StatusRequestEntityTooLarge, codePayloadTooLarge, "O corpo da requisição é grande demais.", 0)
		return false
	}
	msg := "JSON inválido."
	var te *json.UnmarshalTypeError
	if errors.As(err, &te) && te.Field != "" {
		msg = "Campo com tipo inválido: " + te.Field + "."
	} else if errors.Is(err, io.EOF) {
		msg = "Corpo da requisição vazio."
	} else if field, ok := strings.CutPrefix(err.Error(), "json: unknown field "); ok {
		msg = "Campo desconhecido: " + strings.Trim(field, `"`) + "."
	}
	writeError(w, http.StatusBadRequest, codeBadRequest, msg, 0)
	return false
}

func isTooLarge(err error) bool {
	var mbe *http.MaxBytesError
	return errors.As(err, &mbe)
}
