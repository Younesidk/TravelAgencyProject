package services

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"travelagency/internal/clients"
	"travelagency/internal/messages"
	"travelagency/internal/models"
	"travelagency/internal/validators"
)

const maxGuests = 20

// BookingService implements the CRUD of bookings and of their scheduled
// activities. Every write goes through validators/date_validator.go.
type BookingService struct {
	db *gorm.DB
}

// NewBookingService builds the service.
func NewBookingService(db *gorm.DB) *BookingService {
	return &BookingService{db: db}
}

// BookingActivityInput schedules one activity inside a booking.
type BookingActivityInput struct {
	ActivityID    uint   `json:"activity_id"`
	ScheduledDate string `json:"scheduled_date"`
	ScheduledTime string `json:"scheduled_time"`
	Notes         string `json:"notes"`
}

// BookingInput is the body of POST /api/bookings.
type BookingInput struct {
	CustomerName        string                 `json:"customer_name"`
	CustomerEmail       string                 `json:"customer_email"`
	HotelID             uint                   `json:"hotel_id"`
	CheckInDate         string                 `json:"check_in_date"`
	CheckOutDate        string                 `json:"check_out_date"`
	Guests              int                    `json:"guests"`
	FlightNumber        string                 `json:"flight_number"`
	ReturnFlightNumber  string                 `json:"return_flight_number"`
	FlightOrigin        string                 `json:"flight_origin"`
	FlightDestination   string                 `json:"flight_destination"`
	FlightDepartureDate string                 `json:"flight_departure_date"`
	FlightReturnDate    string                 `json:"flight_return_date"`
	Activities          []BookingActivityInput `json:"activities"`
}

// BookingUpdateInput is the body of PUT /api/bookings/:id. A nil pointer
// leaves the field unchanged.
type BookingUpdateInput struct {
	CustomerName        *string `json:"customer_name"`
	CustomerEmail       *string `json:"customer_email"`
	CheckInDate         *string `json:"check_in_date"`
	CheckOutDate        *string `json:"check_out_date"`
	Guests              *int    `json:"guests"`
	FlightNumber        *string `json:"flight_number"`
	ReturnFlightNumber  *string `json:"return_flight_number"`
	FlightOrigin        *string `json:"flight_origin"`
	FlightDestination   *string `json:"flight_destination"`
	FlightDepartureDate *string `json:"flight_departure_date"`
	FlightReturnDate    *string `json:"flight_return_date"`
}

func (s *BookingService) withRelations() *gorm.DB {
	return s.db.Preload("Hotel").Preload("Destination").
		Preload("Activities", func(db *gorm.DB) *gorm.DB {
			return db.Order("scheduled_date, scheduled_time, id")
		}).
		Preload("Activities.Activity")
}

// List returns every booking, newest first.
func (s *BookingService) List() ([]models.Booking, error) {
	var bookings []models.Booking
	if err := s.withRelations().Order("id DESC").Find(&bookings).Error; err != nil {
		return nil, err
	}
	return bookings, nil
}

// Get returns one booking with its hotel, destination and activities.
func (s *BookingService) Get(id uint) (*models.Booking, error) {
	var booking models.Booking
	if err := s.withRelations().First(&booking, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &booking, nil
}

// Create validates and stores a booking together with its activities, in one
// transaction. today is the reference date for the "not in the past" rules.
func (s *BookingService) Create(in BookingInput, today time.Time) (*models.Booking, error) {
	errs := validators.FieldErrors{}

	booking := models.Booking{
		CustomerName:        strings.TrimSpace(in.CustomerName),
		CustomerEmail:       strings.TrimSpace(in.CustomerEmail),
		HotelID:             in.HotelID,
		CheckInDate:         in.CheckInDate,
		CheckOutDate:        in.CheckOutDate,
		Guests:              in.Guests,
		FlightNumber:        in.FlightNumber,
		ReturnFlightNumber:  in.ReturnFlightNumber,
		FlightOrigin:        in.FlightOrigin,
		FlightDestination:   in.FlightDestination,
		FlightDepartureDate: in.FlightDepartureDate,
		FlightReturnDate:    in.FlightReturnDate,
		Status:              models.BookingConfirmed,
	}

	var hotel models.Hotel
	if in.HotelID == 0 {
		errs.Add("hotel_id", messages.New("hotel.required", "a hotel is required"))
	} else if err := s.db.First(&hotel, in.HotelID).Error; err != nil {
		errs.Add("hotel_id", messages.New("hotel.not_found", fmt.Sprintf("hotel %d does not exist in the database", in.HotelID), "id", fmt.Sprint(in.HotelID)))
	}
	booking.DestinationID = hotel.DestinationID

	checkIn, checkOut := s.validateCore(&booking, today, errs)

	// Activities can only be checked against the stay once the stay is valid.
	stayIsValid := errs["check_in_date"].Code == "" && errs["check_out_date"].Code == ""
	for i, a := range in.Activities {
		field := fmt.Sprintf("activities[%d]", i)
		activity, err := s.findActivity(a.ActivityID, hotel.DestinationID)
		if err != nil {
			errs.Add(field+".activity_id", messages.From(err))
			continue
		}
		if stayIsValid {
			for key, msg := range validators.ValidateActivitySchedule(a.ScheduledDate, a.ScheduledTime, checkIn, checkOut) {
				named := msg.With("activity", activity.Name)
				named.Text = activity.Name + ": " + msg.Text
				errs.Add(field+"."+key, named)
			}
		}
		booking.Activities = append(booking.Activities, models.BookingActivity{
			ActivityID:    a.ActivityID,
			ScheduledDate: a.ScheduledDate,
			ScheduledTime: a.ScheduledTime,
			Notes:         truncate(strings.TrimSpace(a.Notes), 500),
		})
	}

	if errs.HasErrors() {
		return nil, errs
	}

	booking.TotalPrice = BookingTotal(hotel.PricePerNight, validators.Nights(checkIn, checkOut), booking.Guests)
	if err := s.db.Create(&booking).Error; err != nil { // inserts the booking and its activities atomically
		return nil, err
	}
	return s.Get(booking.ID)
}

// Update changes a booking and validates the result again from scratch:
// the stay rules, the flight rules, and every activity already attached,
// which must still fall inside the new dates.
func (s *BookingService) Update(id uint, in BookingUpdateInput, today time.Time) (*models.Booking, error) {
	booking, err := s.Get(id)
	if err != nil {
		return nil, err
	}
	if booking.Status == models.BookingCancelled {
		return nil, conflict("booking.cancelled", "a cancelled booking cannot be modified")
	}

	setString(&booking.CustomerName, in.CustomerName)
	setString(&booking.CustomerEmail, in.CustomerEmail)
	setString(&booking.CheckInDate, in.CheckInDate)
	setString(&booking.CheckOutDate, in.CheckOutDate)
	setString(&booking.FlightNumber, in.FlightNumber)
	setString(&booking.ReturnFlightNumber, in.ReturnFlightNumber)
	setString(&booking.FlightOrigin, in.FlightOrigin)
	setString(&booking.FlightDestination, in.FlightDestination)
	setString(&booking.FlightDepartureDate, in.FlightDepartureDate)
	setString(&booking.FlightReturnDate, in.FlightReturnDate)
	if in.Guests != nil {
		booking.Guests = *in.Guests
	}

	errs := validators.FieldErrors{}
	checkIn, checkOut := s.validateCore(booking, today, errs)

	if errs["check_in_date"].Code == "" && errs["check_out_date"].Code == "" {
		// Re-validation of attached activities against the new range.
		var outside []string
		for _, a := range booking.Activities {
			if actErrs := validators.ValidateActivitySchedule(a.ScheduledDate, a.ScheduledTime, checkIn, checkOut); actErrs["scheduled_date"].Code != "" {
				name := fmt.Sprintf("activity #%d", a.ActivityID)
				if a.Activity != nil {
					name = a.Activity.Name
				}
				outside = append(outside, fmt.Sprintf("%s (%s)", name, a.ScheduledDate))
			}
		}
		if len(outside) > 0 {
			errs.Add("activities", messages.New("activities.outside_new_dates", fmt.Sprintf(
				"the new dates %s to %s leave %d scheduled activity(ies) outside the stay: %s. Move or remove them first.",
				booking.CheckInDate, booking.CheckOutDate, len(outside), strings.Join(outside, "; ")),
				"from", booking.CheckInDate, "to", booking.CheckOutDate,
				"count", fmt.Sprint(len(outside)), "list", strings.Join(outside, "; ")))
		}
	}

	if errs.HasErrors() {
		return nil, errs
	}

	price := 0.0
	if booking.Hotel != nil {
		price = booking.Hotel.PricePerNight
	}
	updates := map[string]any{
		"customer_name":         booking.CustomerName,
		"customer_email":        booking.CustomerEmail,
		"check_in_date":         booking.CheckInDate,
		"check_out_date":        booking.CheckOutDate,
		"guests":                booking.Guests,
		"flight_number":         booking.FlightNumber,
		"return_flight_number":  booking.ReturnFlightNumber,
		"flight_origin":         booking.FlightOrigin,
		"flight_destination":    booking.FlightDestination,
		"flight_departure_date": booking.FlightDepartureDate,
		"flight_return_date":    booking.FlightReturnDate,
		"total_price":           BookingTotal(price, validators.Nights(checkIn, checkOut), booking.Guests),
	}
	if err := s.db.Model(&models.Booking{}).Where("id = ?", id).Updates(updates).Error; err != nil {
		return nil, err
	}
	return s.Get(id)
}

// Cancel marks a booking as cancelled; the row and its activities are kept.
func (s *BookingService) Cancel(id uint) (*models.Booking, error) {
	if _, err := s.Get(id); err != nil {
		return nil, err
	}
	if err := s.db.Model(&models.Booking{}).Where("id = ?", id).Update("status", models.BookingCancelled).Error; err != nil {
		return nil, err
	}
	return s.Get(id)
}

// Delete removes a booking and its scheduled activities.
func (s *BookingService) Delete(id uint) error {
	if _, err := s.Get(id); err != nil {
		return err
	}
	return s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("booking_id = ?", id).Delete(&models.BookingActivity{}).Error; err != nil {
			return err
		}
		return tx.Delete(&models.Booking{}, id).Error
	})
}

// AddActivity schedules an activity on a day of the booking.
func (s *BookingService) AddActivity(bookingID uint, in BookingActivityInput) (*models.Booking, error) {
	booking, err := s.Get(bookingID)
	if err != nil {
		return nil, err
	}
	if booking.Status == models.BookingCancelled {
		return nil, conflict("booking.cancelled", "a cancelled booking cannot be modified")
	}

	errs := validators.FieldErrors{}
	if _, err := s.findActivity(in.ActivityID, booking.DestinationID); err != nil {
		errs.Add("activity_id", messages.From(err))
	}
	// The stored dates were validated when the booking was written.
	checkIn, errIn := validators.ParseDate(booking.CheckInDate)
	checkOut, errOut := validators.ParseDate(booking.CheckOutDate)
	if errIn != nil || errOut != nil {
		return nil, fmt.Errorf("booking %d has invalid stored dates", bookingID)
	}
	errs.Merge(validators.ValidateActivitySchedule(in.ScheduledDate, in.ScheduledTime, checkIn, checkOut))
	if errs.HasErrors() {
		return nil, errs
	}

	row := models.BookingActivity{
		BookingID:     bookingID,
		ActivityID:    in.ActivityID,
		ScheduledDate: in.ScheduledDate,
		ScheduledTime: in.ScheduledTime,
		Notes:         truncate(strings.TrimSpace(in.Notes), 500),
	}
	if err := s.db.Create(&row).Error; err != nil {
		return nil, err
	}
	return s.Get(bookingID)
}

// RemoveActivity unschedules one activity of a booking.
func (s *BookingService) RemoveActivity(bookingID, bookingActivityID uint) (*models.Booking, error) {
	res := s.db.Where("id = ? AND booking_id = ?", bookingActivityID, bookingID).Delete(&models.BookingActivity{})
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, ErrNotFound
	}
	return s.Get(bookingID)
}

// validateCore checks the customer, guest, stay and flight fields of a
// booking and normalises the flight codes. It returns the parsed stay dates.
func (s *BookingService) validateCore(b *models.Booking, today time.Time, errs validators.FieldErrors) (checkIn, checkOut time.Time) {
	if b.CustomerName == "" {
		errs.Add("customer_name", messages.New("customer.name_required", "customer name is required"))
	} else if len(b.CustomerName) > 160 {
		errs.Add("customer_name", messages.New("customer.name_too_long", "customer name is limited to 160 characters", "max", "160"))
	}
	if !validEmail(b.CustomerEmail) {
		errs.Add("customer_email", messages.New("customer.email_invalid", "a valid customer e-mail is required"))
	}
	if b.Guests < 1 || b.Guests > maxGuests {
		errs.Add("guests", messages.New("guests.range", fmt.Sprintf("guests must be between 1 and %d", maxGuests), "max", fmt.Sprint(maxGuests)))
	}

	checkIn, checkOut, stayErrs := validators.ValidateStay(b.CheckInDate, b.CheckOutDate, today)
	errs.Merge(stayErrs)

	// Flight: numbers and airports are optional, but must be well formed.
	b.FlightNumber = normalizeFlightField(b.FlightNumber, "flight_number", errs)
	b.ReturnFlightNumber = normalizeFlightField(b.ReturnFlightNumber, "return_flight_number", errs)
	b.FlightOrigin = normalizeAirportField(b.FlightOrigin, "flight_origin", errs)
	b.FlightDestination = normalizeAirportField(b.FlightDestination, "flight_destination", errs)

	dep, ret, flightErrs := validators.ValidateFlightDates(b.FlightDepartureDate, b.FlightReturnDate, today)
	errs.Merge(flightErrs)
	if !stayErrs.HasErrors() {
		errs.Merge(validators.ValidateFlightAgainstStay(dep, ret, checkIn, checkOut))
	}
	if b.ReturnFlightNumber != "" && b.FlightReturnDate == "" {
		errs.Add("flight_return_date", messages.New("flight.return_needs_date", "a return flight needs a return date"))
	}
	return checkIn, checkOut
}

// findActivity loads an activity and checks that it belongs to the booking's
// destination: a museum in Rome cannot be scheduled during a stay in Paris.
func (s *BookingService) findActivity(activityID, destinationID uint) (*models.Activity, error) {
	var activity models.Activity
	if err := s.db.First(&activity, activityID).Error; err != nil {
		return nil, messages.New("activity.not_found", fmt.Sprintf("activity %d does not exist in the database", activityID), "id", fmt.Sprint(activityID))
	}
	if destinationID != 0 && activity.DestinationID != destinationID {
		return nil, messages.New("activity.wrong_destination", fmt.Sprintf("%q is not in the destination of this booking", activity.Name), "name", activity.Name)
	}
	return &activity, nil
}

func setString(target *string, value *string) {
	if value != nil {
		*target = strings.TrimSpace(*value)
	}
}

func normalizeFlightField(value, field string, errs validators.FieldErrors) string {
	if strings.TrimSpace(value) == "" {
		return ""
	}
	fn, err := clients.NormalizeFlightNumber(value)
	if err != nil {
		errs.Add(field, messages.From(err))
		return value
	}
	return fn
}

func normalizeAirportField(value, field string, errs validators.FieldErrors) string {
	if strings.TrimSpace(value) == "" {
		return ""
	}
	code, err := clients.NormalizeAirport(value)
	if err != nil {
		errs.Add(field, messages.From(err))
		return value
	}
	return code
}
