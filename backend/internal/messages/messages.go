// Package messages defines the user-facing messages the API sends.
//
// A message is never only an English sentence: it carries a stable Code and
// the Params needed to rebuild it, plus the English Text for API clients and
// logs. The frontend looks the code up in its dictionaries
// (frontend/src/i18n/) and shows the message in English, French or Arabic,
// so the backend does not need to know the user's language.
//
//	{ "code": "checkin.past", "params": { "date": "2026-11-27", "today": "2026-11-29" },
//	  "text": "check-in 2026-11-27 is in the past (today is 2026-11-29)" }
package messages

import "errors"

// Message is one translatable message.
type Message struct {
	Code   string            `json:"code"`
	Params map[string]string `json:"params,omitempty"`
	Text   string            `json:"text"`
}

// New builds a message. kv lists the parameters as key, value pairs.
func New(code, text string, kv ...string) Message {
	m := Message{Code: code, Text: text}
	if len(kv) > 0 {
		m.Params = make(map[string]string, len(kv)/2)
		for i := 0; i+1 < len(kv); i += 2 {
			m.Params[kv[i]] = kv[i+1]
		}
	}
	return m
}

// Error lets a Message travel as an error value.
func (m Message) Error() string { return m.Text }

// With returns a copy of m with one more parameter.
func (m Message) With(key, value string) Message {
	params := make(map[string]string, len(m.Params)+1)
	for k, v := range m.Params {
		params[k] = v
	}
	params[key] = value
	m.Params = params
	return m
}

// From turns any error into a Message. An error that already is (or wraps) a
// Message keeps its code; any other error becomes the generic "error" code,
// whose text is shown as is in every language.
func From(err error) Message {
	var m Message
	if errors.As(err, &m) {
		return m
	}
	return New("error", err.Error(), "error", err.Error())
}
