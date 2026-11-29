// Package validators holds every date and time rule of the application.
//
// The same rules are mirrored on the client in
// frontend/src/validation/dateSchemas.ts. The frontend copy gives instant
// feedback; this package is the authority: a request that breaks a rule is
// answered with HTTP 400 and one message per offending field.
//
// Rules
//  1. Dates are strict "YYYY-MM-DD" and must exist in the calendar
//     (2026-02-30 and 2026-04-31 are rejected).
//  2. check_in_date cannot be in the past (date-only comparison with today).
//  3. check_out_date must be strictly after check_in_date (at least 1 night).
//  4. A stay cannot exceed MaxStayNights nights.
//  5. check_in_date cannot be more than MaxAdvanceYears years from today.
//  6. An activity's scheduled_date must fall inside [check_in, check_out],
//     both ends included; its optional scheduled_time is strict "HH:MM" (24 h).
//  7. A flight's departure date cannot be in the past and its return date
//     cannot precede the departure.
//  8. When a flight is attached to a stay: the outbound flight cannot depart
//     after check-in, and the return flight cannot depart before check-out.
package validators

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"
)

const (
	// DateLayout is the only accepted date format.
	DateLayout = "2006-01-02"
	// MaxStayNights is the longest stay that can be booked.
	MaxStayNights = 90
	// MaxAdvanceYears is how far ahead a check-in can be.
	MaxAdvanceYears = 2
)

var (
	datePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	timePattern = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)
)

// FieldErrors maps a JSON field name to the reason it was rejected.
type FieldErrors map[string]string

// Add records msg for field unless that field already has an error, so the
// first (most basic) problem is the one reported.
func (fe FieldErrors) Add(field, msg string) {
	if _, exists := fe[field]; !exists {
		fe[field] = msg
	}
}

// Merge copies the errors of other into fe.
func (fe FieldErrors) Merge(other FieldErrors) {
	for field, msg := range other {
		fe.Add(field, msg)
	}
}

// HasErrors reports whether at least one field was rejected.
func (fe FieldErrors) HasErrors() bool { return len(fe) > 0 }

// Error makes FieldErrors usable as an error value.
func (fe FieldErrors) Error() string {
	parts := make([]string, 0, len(fe))
	for field, msg := range fe {
		parts = append(parts, field+": "+msg)
	}
	sort.Strings(parts)
	return strings.Join(parts, "; ")
}

// Today returns the current local date at midnight UTC. Every date in this
// package is represented that way, so comparisons never involve a time of day.
func Today() time.Time {
	now := time.Now()
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
}

// ParseDate parses a strict YYYY-MM-DD calendar date.
func ParseDate(value string) (time.Time, error) {
	if value == "" {
		return time.Time{}, fmt.Errorf("date is required (YYYY-MM-DD)")
	}
	if !datePattern.MatchString(value) {
		return time.Time{}, fmt.Errorf("%q is not in YYYY-MM-DD format", value)
	}
	// time.Parse rejects impossible dates such as 2026-02-30.
	t, err := time.ParseInLocation(DateLayout, value, time.UTC)
	if err != nil {
		return time.Time{}, fmt.Errorf("%q is not a real calendar date", value)
	}
	return t, nil
}

// FormatDate renders t as YYYY-MM-DD.
func FormatDate(t time.Time) string { return t.Format(DateLayout) }

// Nights returns the number of nights between two dates.
func Nights(checkIn, checkOut time.Time) int {
	return int(checkOut.Sub(checkIn).Hours() / 24)
}

// ValidateStay checks rules 1 to 5 on a check-in / check-out pair.
// The parsed dates are only meaningful when the returned FieldErrors is empty.
func ValidateStay(checkIn, checkOut string, today time.Time) (in, out time.Time, errs FieldErrors) {
	errs = FieldErrors{}

	in, errIn := ParseDate(checkIn)
	if errIn != nil {
		errs.Add("check_in_date", errIn.Error())
	}
	out, errOut := ParseDate(checkOut)
	if errOut != nil {
		errs.Add("check_out_date", errOut.Error())
	}

	if errIn == nil {
		if in.Before(today) {
			errs.Add("check_in_date", fmt.Sprintf("check-in %s is in the past (today is %s)", checkIn, FormatDate(today)))
		}
		if latest := today.AddDate(MaxAdvanceYears, 0, 0); in.After(latest) {
			errs.Add("check_in_date", fmt.Sprintf("check-in cannot be more than %d years ahead (latest: %s)", MaxAdvanceYears, FormatDate(latest)))
		}
	}

	if errIn == nil && errOut == nil {
		switch {
		case out.Equal(in):
			errs.Add("check_out_date", "check-out must be at least 1 night after check-in (same day given)")
		case out.Before(in):
			errs.Add("check_out_date", fmt.Sprintf("check-out %s is before check-in %s", checkOut, checkIn))
		case Nights(in, out) > MaxStayNights:
			errs.Add("check_out_date", fmt.Sprintf("stay of %d nights exceeds the maximum of %d nights", Nights(in, out), MaxStayNights))
		}
	}

	return in, out, errs
}

// ValidateActivitySchedule checks rule 6: the scheduled date must be inside
// the stay (inclusive) and the optional time must be HH:MM.
func ValidateActivitySchedule(scheduledDate, scheduledTime string, checkIn, checkOut time.Time) FieldErrors {
	errs := FieldErrors{}

	day, err := ParseDate(scheduledDate)
	if err != nil {
		errs.Add("scheduled_date", err.Error())
	} else if day.Before(checkIn) || day.After(checkOut) {
		errs.Add("scheduled_date", fmt.Sprintf("activity date %s is outside the stay (%s to %s, both included)",
			scheduledDate, FormatDate(checkIn), FormatDate(checkOut)))
	}

	if msg := ValidateTime(scheduledTime); msg != "" {
		errs.Add("scheduled_time", msg)
	}
	return errs
}

// ValidateTime returns an error message when value is neither empty nor a
// strict 24-hour HH:MM time.
func ValidateTime(value string) string {
	if value == "" || timePattern.MatchString(value) {
		return ""
	}
	return fmt.Sprintf("%q is not a valid time (expected HH:MM, 00:00 to 23:59)", value)
}

// ValidateFlightDates checks rule 7. Both dates are optional; a return date
// without a departure date is rejected. The returned pointers are nil for
// dates that were not provided or not valid.
func ValidateFlightDates(departure, returnDate string, today time.Time) (dep, ret *time.Time, errs FieldErrors) {
	errs = FieldErrors{}

	if departure != "" {
		d, err := ParseDate(departure)
		switch {
		case err != nil:
			errs.Add("flight_departure_date", err.Error())
		case d.Before(today):
			errs.Add("flight_departure_date", fmt.Sprintf("flight departure %s is in the past", departure))
		default:
			dep = &d
		}
	}

	if returnDate != "" {
		r, err := ParseDate(returnDate)
		switch {
		case err != nil:
			errs.Add("flight_return_date", err.Error())
		case departure == "":
			errs.Add("flight_return_date", "a return date needs a departure date")
		case dep != nil && r.Before(*dep):
			errs.Add("flight_return_date", fmt.Sprintf("return flight %s is before the departure %s", returnDate, departure))
		default:
			ret = &r
		}
	}

	return dep, ret, errs
}

// ValidateFlightAgainstStay checks rule 8 for flights attached to a booking.
func ValidateFlightAgainstStay(dep, ret *time.Time, checkIn, checkOut time.Time) FieldErrors {
	errs := FieldErrors{}
	if dep != nil && dep.After(checkIn) {
		errs.Add("flight_departure_date", fmt.Sprintf("outbound flight %s departs after the hotel check-in %s",
			FormatDate(*dep), FormatDate(checkIn)))
	}
	if ret != nil && ret.Before(checkOut) {
		errs.Add("flight_return_date", fmt.Sprintf("return flight %s departs before the hotel check-out %s",
			FormatDate(*ret), FormatDate(checkOut)))
	}
	return errs
}
