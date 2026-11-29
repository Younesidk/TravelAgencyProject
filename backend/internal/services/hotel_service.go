package services

import (
	"errors"
	"fmt"
	"net/mail"
	"net/url"
	"strings"
	"time"

	"gorm.io/gorm"

	"travelagency/internal/messages"
	"travelagency/internal/models"
	"travelagency/internal/validators"
)

// HotelService implements the CRUD of the Hotels Database Manager. These
// operations touch SQLite only: no external API is involved.
type HotelService struct {
	db *gorm.DB
}

// NewHotelService builds the service.
func NewHotelService(db *gorm.DB) *HotelService {
	return &HotelService{db: db}
}

// HotelInput carries the editable fields of a hotel. A nil pointer means
// "not sent": on update that field keeps its current value.
type HotelInput struct {
	Name          *string  `json:"name"`
	DestinationID *uint    `json:"destination_id"`
	Address       *string  `json:"address"`
	Lat           *float64 `json:"lat"`
	Lon           *float64 `json:"lon"`
	Stars         *int     `json:"stars"`
	PricePerNight *float64 `json:"price_per_night"`
	Website       *string  `json:"website"`
	Phone         *string  `json:"phone"`
	Email         *string  `json:"email"`
	Description   *string  `json:"description"`
	ImageURL      *string  `json:"image_url"`
}

// HotelFilter narrows the hotel list.
type HotelFilter struct {
	DestinationID uint
	Query         string
	SourceAPI     string
}

// List returns hotels with their destination, newest first.
func (s *HotelService) List(f HotelFilter) ([]models.Hotel, error) {
	q := s.db.Preload("Destination").Order("id DESC")
	if f.DestinationID != 0 {
		q = q.Where("destination_id = ?", f.DestinationID)
	}
	if f.SourceAPI != "" {
		q = q.Where("source_api = ?", f.SourceAPI)
	}
	if text := strings.TrimSpace(f.Query); text != "" {
		q = q.Where("name LIKE ?", "%"+text+"%")
	}
	var hotels []models.Hotel
	if err := q.Limit(500).Find(&hotels).Error; err != nil {
		return nil, err
	}
	return hotels, nil
}

// Get returns one hotel with its destination.
func (s *HotelService) Get(id uint) (*models.Hotel, error) {
	var hotel models.Hotel
	if err := s.db.Preload("Destination").First(&hotel, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &hotel, nil
}

// Create inserts a hotel entered by the agency. It is stored with
// source_api = "manual" and a generated external_id, so it follows the same
// (source_api, external_id) referencing rule as API hotels.
func (s *HotelService) Create(in HotelInput) (*models.Hotel, error) {
	hotel := models.Hotel{
		SourceAPI:  models.SourceManual,
		ExternalID: fmt.Sprintf("agency-%d", time.Now().UnixNano()),
	}
	errs := validators.FieldErrors{}
	if in.Name == nil {
		errs.Add("name", messages.New("hotel.name_required", "name is required"))
	}
	if in.DestinationID == nil {
		errs.Add("destination_id", messages.New("hotel.destination_required", "destination is required"))
	}
	s.apply(&hotel, in, errs)
	if errs.HasErrors() {
		return nil, errs
	}
	// A price the agency did not type starts at the base rate of the category.
	if in.PricePerNight == nil {
		hotel.PricePerNight = AgencyRateForStars(hotel.Stars)
	}
	if err := s.db.Create(&hotel).Error; err != nil {
		return nil, err
	}
	return s.Get(hotel.ID)
}

// Update changes the fields present in the input.
func (s *HotelService) Update(id uint, in HotelInput) (*models.Hotel, error) {
	hotel, err := s.Get(id)
	if err != nil {
		return nil, err
	}
	errs := validators.FieldErrors{}
	s.apply(hotel, in, errs)
	if errs.HasErrors() {
		return nil, errs
	}
	hotel.Destination = nil // the association is not edited through the hotel
	if err := s.db.Save(hotel).Error; err != nil {
		return nil, err
	}
	return s.Get(id)
}

// Delete removes a hotel. A hotel referenced by a booking cannot be deleted:
// the foreign key bookings.hotel_id protects it.
func (s *HotelService) Delete(id uint) error {
	if _, err := s.Get(id); err != nil {
		return err
	}
	var bookings int64
	if err := s.db.Model(&models.Booking{}).Where("hotel_id = ?", id).Count(&bookings).Error; err != nil {
		return err
	}
	if bookings > 0 {
		return conflict("hotel.has_bookings", fmt.Sprintf(
			"this hotel is referenced by %d booking(s) (foreign key bookings.hotel_id): delete those bookings first", bookings),
			"count", fmt.Sprint(bookings))
	}
	return s.db.Delete(&models.Hotel{}, id).Error
}

// apply validates the input and copies the provided fields onto the hotel.
func (s *HotelService) apply(hotel *models.Hotel, in HotelInput, errs validators.FieldErrors) {
	if in.Name != nil {
		name := strings.TrimSpace(*in.Name)
		switch {
		case name == "":
			errs.Add("name", messages.New("hotel.name_required", "name is required"))
		case len(name) > 200:
			errs.Add("name", messages.New("hotel.name_too_long", "name is limited to 200 characters", "max", "200"))
		default:
			hotel.Name = name
		}
	}
	if in.DestinationID != nil {
		var count int64
		s.db.Model(&models.Destination{}).Where("id = ?", *in.DestinationID).Count(&count)
		if count == 0 {
			errs.Add("destination_id", messages.New("hotel.destination_unknown", "this destination does not exist: search the city once in Trip Explorer to create it"))
		} else {
			hotel.DestinationID = *in.DestinationID
		}
	}
	if in.Stars != nil {
		if *in.Stars < 0 || *in.Stars > 5 {
			errs.Add("stars", messages.New("hotel.stars_range", "stars must be between 0 (unrated) and 5"))
		} else {
			hotel.Stars = *in.Stars
		}
	}
	if in.PricePerNight != nil {
		if *in.PricePerNight < 0 || *in.PricePerNight > 100000 {
			errs.Add("price_per_night", messages.New("hotel.price_range", "price per night must be between 0 and 100000", "max", "100000"))
		} else {
			hotel.PricePerNight = *in.PricePerNight
		}
	}
	if in.Lat != nil {
		if *in.Lat < -90 || *in.Lat > 90 {
			errs.Add("lat", messages.New("hotel.lat_range", "latitude must be between -90 and 90"))
		} else {
			hotel.Lat = *in.Lat
		}
	}
	if in.Lon != nil {
		if *in.Lon < -180 || *in.Lon > 180 {
			errs.Add("lon", messages.New("hotel.lon_range", "longitude must be between -180 and 180"))
		} else {
			hotel.Lon = *in.Lon
		}
	}
	if in.Email != nil {
		email := strings.TrimSpace(*in.Email)
		if email != "" && !validEmail(email) {
			errs.Add("email", messages.New("email.invalid", "this is not a valid e-mail address"))
		} else {
			hotel.Email = email
		}
	}
	if in.Website != nil {
		website := strings.TrimSpace(*in.Website)
		if website != "" && !validHTTPURL(website) {
			errs.Add("website", messages.New("url.invalid", "website must start with http:// or https://"))
		} else {
			hotel.Website = website
		}
	}
	if in.ImageURL != nil {
		image := strings.TrimSpace(*in.ImageURL)
		if image != "" && !validHTTPURL(image) {
			errs.Add("image_url", messages.New("url.invalid", "image URL must start with http:// or https://"))
		} else {
			hotel.ImageURL = image
		}
	}
	if in.Address != nil {
		hotel.Address = truncate(strings.TrimSpace(*in.Address), 300)
	}
	if in.Phone != nil {
		hotel.Phone = truncate(strings.TrimSpace(*in.Phone), 60)
	}
	if in.Description != nil {
		hotel.Description = truncate(strings.TrimSpace(*in.Description), 1000)
	}
}

func validEmail(value string) bool {
	addr, err := mail.ParseAddress(value)
	return err == nil && addr.Address == value && strings.Contains(value[strings.LastIndex(value, "@")+1:], ".")
}

func validHTTPURL(value string) bool {
	u, err := url.Parse(value)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != ""
}
