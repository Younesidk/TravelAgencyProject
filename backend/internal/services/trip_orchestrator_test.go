package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"travelagency/internal/clients"
	"travelagency/internal/models"
)

func codes(t *testing.T, kind string, geoapifyConfigured, explainMissingKey bool, errOverpass, errGeoapify error) []string {
	t.Helper()
	var got []string
	for _, notice := range providerNotices(kind, "", geoapifyConfigured, explainMissingKey, errOverpass, errGeoapify) {
		got = append(got, notice.Code)
	}
	return got
}

// A provider that fails is only mentioned when the other one did not answer.
func TestProviderNoticesAreSilentWhenTheOtherProviderAnswered(t *testing.T) {
	failed := errors.New("timed out")

	tests := []struct {
		name               string
		geoapifyConfigured bool
		explainMissingKey  bool
		errOverpass        error
		errGeoapify        error
		want               []string
	}{
		{"both answered", true, true, nil, nil, nil},
		{"overpass failed, geoapify answered", true, true, failed, nil, nil},
		{"geoapify failed, overpass answered", true, true, nil, failed, nil},
		{"both failed", true, true, failed, failed, []string{"places.overpass_failed", "places.geoapify_failed"}},
		{"no geoapify key, overpass answered", false, true, nil, nil, []string{"places.no_geoapify_key"}},
		{"no geoapify key, overpass failed", false, true, failed, nil, []string{"places.overpass_failed", "places.no_geoapify_key"}},
		{"no geoapify key, explained elsewhere", false, false, failed, nil, []string{"places.overpass_failed"}},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := codes(t, "hotels", tc.geoapifyConfigured, tc.explainMissingKey, tc.errOverpass, tc.errGeoapify)
			if len(got) != len(tc.want) {
				t.Fatalf("got notices %v, want %v", got, tc.want)
			}
			for i := range got {
				if got[i] != tc.want[i] {
					t.Fatalf("got notices %v, want %v", got, tc.want)
				}
			}
		})
	}
}

// One Overpass lookup has a deadline: short when Geoapify Places can answer
// in its place, longer when Overpass is the only provider.
func TestOverpassContextHasADeadline(t *testing.T) {
	tests := []struct {
		name   string
		apiKey string
		budget time.Duration
	}{
		{"with Geoapify as backup", "test-key", overpassBudgetWithBackup},
		{"Overpass alone", "", overpassBudgetAlone},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			o := &TripOrchestrator{geoapify: clients.NewGeoapifyClient(tc.apiKey, clients.NopRecorder{})}

			ctx, cancel := o.overpassContext(context.Background())
			defer cancel()

			deadline, ok := ctx.Deadline()
			if !ok {
				t.Fatal("the Overpass context has no deadline")
			}
			remaining := time.Until(deadline)
			if remaining > tc.budget || remaining < tc.budget-time.Second {
				t.Fatalf("deadline in %v, want about %v", remaining, tc.budget)
			}
		})
	}

	t.Run("ends with the search that started it", func(t *testing.T) {
		o := &TripOrchestrator{geoapify: clients.NewGeoapifyClient("test-key", clients.NopRecorder{})}
		parent, stop := context.WithCancel(context.Background())
		ctx, cancel := o.overpassContext(parent)
		defer cancel()

		stop()
		select {
		case <-ctx.Done():
		case <-time.After(time.Second):
			t.Fatal("the Overpass context outlived its parent")
		}
	})
}

// The same hotel stored once per provider is shown once, as its more complete row.
func TestUniqueHotelsKeepsTheMoreCompleteRow(t *testing.T) {
	rows := []models.Hotel{
		{ID: 1, SourceAPI: "overpass", Name: "Hotel AZ", Lat: 36.7300, Lon: 3.0900},
		{ID: 2, SourceAPI: "geoapify", Name: "hotel  az", Lat: 36.7301, Lon: 3.0901, Address: "Avenue Rabia Mohamed"},
		{ID: 3, SourceAPI: "overpass", Name: "Hotel AZ", Lat: 36.7700, Lon: 3.0500}, // same name, another part of town
		{ID: 4, SourceAPI: "manual", Name: "Agency House"},                          // no coordinates
		{ID: 5, SourceAPI: "manual", Name: "Agency House"},                          // no coordinates: never merged
		{ID: 6, SourceAPI: "geoapify", Name: "Hôtel Oasis", Lat: 36.7400, Lon: 3.0800, Stars: 5},
	}

	got := map[uint]bool{}
	for _, hotel := range uniqueHotels(rows) {
		got[hotel.ID] = true
	}

	want := []uint{2, 3, 4, 5, 6}
	if len(got) != len(want) {
		t.Fatalf("kept hotels %v, want %v", got, want)
	}
	for _, id := range want {
		if !got[id] {
			t.Fatalf("hotel %d was dropped; kept %v, want %v", id, got, want)
		}
	}
}

func TestUniqueActivitiesKeepsTheMoreCompleteRow(t *testing.T) {
	rows := []models.Activity{
		{ID: 1, Name: "Jardin d'Essai", Lat: 36.7480, Lon: 3.0760},
		{ID: 2, Name: "Jardin d'Essai", Lat: 36.7481, Lon: 3.0761, OpeningHours: "Mo-Su 09:00-18:00"},
		{ID: 3, Name: "Bassin Anglais", Lat: 36.7482, Lon: 3.0762},
	}

	kept := uniqueActivities(rows)
	if len(kept) != 2 {
		t.Fatalf("kept %d activities, want 2", len(kept))
	}
	for _, activity := range kept {
		if activity.ID == 1 {
			t.Fatal("the row without opening hours was kept instead of the complete one")
		}
	}
}
