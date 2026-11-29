package models

import "time"

// Booking statuses.
const (
	BookingConfirmed = "confirmed"
	BookingCancelled = "cancelled"
)

// Booking is a customer's stay in one hotel. Dates are stored as "YYYY-MM-DD"
// text: they are calendar dates without a time zone, and that format sorts
// correctly in SQL.
type Booking struct {
	ID            uint         `gorm:"primaryKey" json:"id"`
	CustomerName  string       `gorm:"size:160;not null" json:"customer_name"`
	CustomerEmail string       `gorm:"size:160;not null" json:"customer_email"`
	DestinationID uint         `gorm:"not null;index" json:"destination_id"`
	Destination   *Destination `gorm:"constraint:OnUpdate:CASCADE,OnDelete:RESTRICT" json:"destination,omitempty"`
	HotelID       uint         `gorm:"not null;index" json:"hotel_id"`
	Hotel         *Hotel       `gorm:"constraint:OnUpdate:CASCADE,OnDelete:RESTRICT" json:"hotel,omitempty"`
	CheckInDate   string       `gorm:"size:10;not null" json:"check_in_date"`
	CheckOutDate  string       `gorm:"size:10;not null" json:"check_out_date"`
	Guests        int          `gorm:"not null;default:1" json:"guests"`

	// Optional flight attached from the Flights tab.
	FlightNumber        string `gorm:"size:12" json:"flight_number"`
	ReturnFlightNumber  string `gorm:"size:12" json:"return_flight_number"`
	FlightOrigin        string `gorm:"size:4" json:"flight_origin"`
	FlightDestination   string `gorm:"size:4" json:"flight_destination"`
	FlightDepartureDate string `gorm:"size:10" json:"flight_departure_date"`
	FlightReturnDate    string `gorm:"size:10" json:"flight_return_date"`

	TotalPrice float64           `json:"total_price"`
	Status     string            `gorm:"size:20;not null;default:confirmed;index" json:"status"`
	Activities []BookingActivity `gorm:"constraint:OnDelete:CASCADE" json:"activities"`
	CreatedAt  time.Time         `json:"created_at"`
	UpdatedAt  time.Time         `json:"updated_at"`
}

// BookingActivity schedules one Activity on one day of a Booking.
type BookingActivity struct {
	ID            uint      `gorm:"primaryKey" json:"id"`
	BookingID     uint      `gorm:"not null;index" json:"booking_id"`
	ActivityID    uint      `gorm:"not null;index" json:"activity_id"`
	Activity      *Activity `gorm:"constraint:OnUpdate:CASCADE,OnDelete:RESTRICT" json:"activity,omitempty"`
	ScheduledDate string    `gorm:"size:10;not null" json:"scheduled_date"`
	ScheduledTime string    `gorm:"size:5" json:"scheduled_time"`
	Notes         string    `gorm:"size:500" json:"notes"`
	CreatedAt     time.Time `json:"created_at"`
}
