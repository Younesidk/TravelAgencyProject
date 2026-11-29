package validators

import (
	"testing"
	"time"

	"travelagency/internal/messages"
)

// A fixed "today" keeps the tests independent of the day they run on.
var today = time.Date(2026, 11, 29, 0, 0, 0, 0, time.UTC)

func mustDate(t *testing.T, value string) time.Time {
	t.Helper()
	d, err := ParseDate(value)
	if err != nil {
		t.Fatalf("ParseDate(%q): unexpected error %v", value, err)
	}
	return d
}

func TestParseDate(t *testing.T) {
	cases := []struct {
		name    string
		value   string
		wantErr bool
	}{
		{"valid date", "2026-12-24", false},
		{"leap day in a leap year", "2028-02-29", false},
		{"leap day in a non-leap year", "2026-02-29", true},
		{"30 February", "2026-02-30", true},
		{"31 April", "2026-04-31", true},
		{"month 13", "2026-13-01", true},
		{"day 00", "2026-05-00", true},
		{"empty", "", true},
		{"slashes", "2026/12/24", true},
		{"day-first order", "24-12-2026", true},
		{"no zero padding", "2026-1-5", true},
		{"with time", "2026-12-24T10:00:00Z", true},
		{"trailing space", "2026-12-24 ", true},
		{"words", "tomorrow", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ParseDate(tc.value)
			if (err != nil) != tc.wantErr {
				t.Fatalf("ParseDate(%q) error = %v, wantErr %v", tc.value, err, tc.wantErr)
			}
		})
	}
}

func TestValidateStay(t *testing.T) {
	cases := []struct {
		name      string
		checkIn   string
		checkOut  string
		wantField string // "" means the stay must be accepted
	}{
		{"one night starting today", "2026-11-29", "2026-11-30", ""},
		{"one week next month", "2026-12-10", "2026-12-17", ""},
		{"exactly 90 nights", "2026-12-01", "2027-03-01", ""},
		{"check-in exactly 2 years ahead", "2028-11-29", "2028-12-02", ""},

		{"check-in yesterday", "2026-11-28", "2026-12-02", "check_in_date"},
		{"check-in last year", "2025-12-10", "2025-12-12", "check_in_date"},
		{"check-in 2 years and 1 day ahead", "2028-11-30", "2028-12-02", "check_in_date"},
		{"check-in malformed", "10/12/2026", "2026-12-12", "check_in_date"},
		{"check-in impossible date", "2027-02-30", "2027-03-02", "check_in_date"},
		{"check-in missing", "", "2026-12-12", "check_in_date"},

		{"same day", "2026-12-10", "2026-12-10", "check_out_date"},
		{"reversed dates", "2026-12-10", "2026-12-08", "check_out_date"},
		{"91 nights", "2026-12-01", "2027-03-02", "check_out_date"},
		{"check-out impossible date", "2027-04-28", "2027-04-31", "check_out_date"},
		{"check-out malformed", "2026-12-10", "not-a-date", "check_out_date"},
		{"check-out missing", "2026-12-10", "", "check_out_date"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, _, errs := ValidateStay(tc.checkIn, tc.checkOut, today)
			if tc.wantField == "" {
				if errs.HasErrors() {
					t.Fatalf("expected a valid stay, got errors: %v", errs)
				}
				return
			}
			if _, ok := errs[tc.wantField]; !ok {
				t.Fatalf("expected an error on %q, got: %v", tc.wantField, errs)
			}
		})
	}
}

func TestValidateStayReportsBothFields(t *testing.T) {
	_, _, errs := ValidateStay("2026-02-30", "garbage", today)
	if len(errs) != 2 {
		t.Fatalf("expected errors on both fields, got: %v", errs)
	}
}

func TestNights(t *testing.T) {
	in, out := mustDate(t, "2026-12-30"), mustDate(t, "2027-01-02")
	if got := Nights(in, out); got != 3 {
		t.Fatalf("Nights across new year = %d, want 3", got)
	}
}

func TestValidateActivitySchedule(t *testing.T) {
	checkIn, checkOut := mustDate(t, "2026-12-10"), mustDate(t, "2026-12-15")

	cases := []struct {
		name      string
		date      string
		clock     string
		wantField string
	}{
		{"on check-in day (inclusive)", "2026-12-10", "", ""},
		{"on check-out day (inclusive)", "2026-12-15", "09:30", ""},
		{"middle of the stay", "2026-12-12", "23:59", ""},
		{"midnight", "2026-12-12", "00:00", ""},

		{"day before check-in", "2026-12-09", "", "scheduled_date"},
		{"day after check-out", "2026-12-16", "", "scheduled_date"},
		{"impossible date", "2026-12-32", "", "scheduled_date"},
		{"missing date", "", "", "scheduled_date"},

		{"hour 24", "2026-12-12", "24:00", "scheduled_time"},
		{"minute 60", "2026-12-12", "12:60", "scheduled_time"},
		{"no zero padding", "2026-12-12", "9:30", "scheduled_time"},
		{"12-hour clock", "2026-12-12", "09:30 PM", "scheduled_time"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			errs := ValidateActivitySchedule(tc.date, tc.clock, checkIn, checkOut)
			if tc.wantField == "" {
				if errs.HasErrors() {
					t.Fatalf("expected a valid schedule, got: %v", errs)
				}
				return
			}
			if _, ok := errs[tc.wantField]; !ok {
				t.Fatalf("expected an error on %q, got: %v", tc.wantField, errs)
			}
		})
	}
}

// Shortening a stay must expose activities that fall outside the new range.
func TestActivityRejectedAfterStayIsShortened(t *testing.T) {
	const activityDay = "2026-12-14"

	in, out, errs := ValidateStay("2026-12-10", "2026-12-15", today)
	if errs.HasErrors() {
		t.Fatalf("original stay should be valid: %v", errs)
	}
	if errs := ValidateActivitySchedule(activityDay, "", in, out); errs.HasErrors() {
		t.Fatalf("activity should fit the original stay: %v", errs)
	}

	in, out, errs = ValidateStay("2026-12-10", "2026-12-13", today)
	if errs.HasErrors() {
		t.Fatalf("shortened stay should be valid: %v", errs)
	}
	if errs := ValidateActivitySchedule(activityDay, "", in, out); !errs.HasErrors() {
		t.Fatal("activity on 2026-12-14 must be rejected once check-out moves to 2026-12-13")
	}
}

func TestValidateFlightDates(t *testing.T) {
	cases := []struct {
		name      string
		departure string
		ret       string
		wantField string
	}{
		{"no flight", "", "", ""},
		{"one way", "2026-12-10", "", ""},
		{"round trip", "2026-12-10", "2026-12-17", ""},
		{"same-day return", "2026-12-10", "2026-12-10", ""},

		{"departure in the past", "2026-11-01", "", "flight_departure_date"},
		{"departure impossible date", "2026-11-31", "", "flight_departure_date"},
		{"departure malformed", "10-12-2026", "", "flight_departure_date"},

		{"return before departure", "2026-12-10", "2026-12-09", "flight_return_date"},
		{"return without departure", "", "2026-12-17", "flight_return_date"},
		{"return malformed", "2026-12-10", "next week", "flight_return_date"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, _, errs := ValidateFlightDates(tc.departure, tc.ret, today)
			if tc.wantField == "" {
				if errs.HasErrors() {
					t.Fatalf("expected valid flight dates, got: %v", errs)
				}
				return
			}
			if _, ok := errs[tc.wantField]; !ok {
				t.Fatalf("expected an error on %q, got: %v", tc.wantField, errs)
			}
		})
	}
}

func TestValidateFlightAgainstStay(t *testing.T) {
	checkIn, checkOut := mustDate(t, "2026-12-10"), mustDate(t, "2026-12-15")
	date := func(v string) *time.Time { d := mustDate(t, v); return &d }

	if errs := ValidateFlightAgainstStay(date("2026-12-10"), date("2026-12-15"), checkIn, checkOut); errs.HasErrors() {
		t.Fatalf("flights on check-in and check-out days should be accepted: %v", errs)
	}
	if errs := ValidateFlightAgainstStay(date("2026-12-09"), nil, checkIn, checkOut); errs.HasErrors() {
		t.Fatalf("flying the day before check-in should be accepted: %v", errs)
	}
	if errs := ValidateFlightAgainstStay(date("2026-12-11"), nil, checkIn, checkOut); errs["flight_departure_date"].Code == "" {
		t.Fatal("an outbound flight after check-in must be rejected")
	}
	if errs := ValidateFlightAgainstStay(nil, date("2026-12-14"), checkIn, checkOut); errs["flight_return_date"].Code == "" {
		t.Fatal("a return flight before check-out must be rejected")
	}
}

func TestFieldErrorsKeepsFirstMessage(t *testing.T) {
	errs := FieldErrors{}
	errs.Add("check_in_date", messages.New("first", "first"))
	errs.Add("check_in_date", messages.New("second", "second"))
	if errs["check_in_date"].Code != "first" {
		t.Fatalf("Add should keep the first message, got %q", errs["check_in_date"].Code)
	}
}

// The frontend translates errors by code: each rule must keep its code and
// send the values the translated sentence needs.
func TestErrorCodesAndParams(t *testing.T) {
	cases := []struct {
		name      string
		errs      FieldErrors
		field     string
		code      string
		wantParam string
	}{
		{"impossible date", second(ValidateStay("2026-02-30", "2026-03-02", today)), "check_in_date", "date.invalid", "value"},
		{"malformed date", second(ValidateStay("30/12/2026", "2027-01-02", today)), "check_in_date", "date.format", "value"},
		{"missing date", second(ValidateStay("", "2027-01-02", today)), "check_in_date", "date.required", ""},
		{"past check-in", second(ValidateStay("2026-11-01", "2026-12-02", today)), "check_in_date", "checkin.past", "today"},
		{"too far ahead", second(ValidateStay("2029-01-01", "2029-01-02", today)), "check_in_date", "checkin.too_far", "latest"},
		{"same day", second(ValidateStay("2026-12-10", "2026-12-10", today)), "check_out_date", "checkout.same_day", ""},
		{"reversed", second(ValidateStay("2026-12-10", "2026-12-08", today)), "check_out_date", "checkout.before_checkin", "check_in"},
		{"too long", second(ValidateStay("2026-12-01", "2027-03-02", today)), "check_out_date", "checkout.too_long", "nights"},
		{"activity outside", ValidateActivitySchedule("2026-12-20", "", mustDate(t, "2026-12-10"), mustDate(t, "2026-12-15")), "scheduled_date", "activity.outside_stay", "from"},
		{"bad time", ValidateActivitySchedule("2026-12-12", "25:00", mustDate(t, "2026-12-10"), mustDate(t, "2026-12-15")), "scheduled_time", "time.invalid", "value"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := tc.errs[tc.field]
			if !ok {
				t.Fatalf("no error on %q: %v", tc.field, tc.errs)
			}
			if got.Code != tc.code {
				t.Fatalf("code = %q, want %q", got.Code, tc.code)
			}
			if got.Text == "" {
				t.Fatal("the English text must not be empty")
			}
			if tc.wantParam != "" && got.Params[tc.wantParam] == "" {
				t.Fatalf("param %q missing in %v", tc.wantParam, got.Params)
			}
		})
	}
}

func second(_ time.Time, _ time.Time, errs FieldErrors) FieldErrors { return errs }
