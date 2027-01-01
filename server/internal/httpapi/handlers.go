package httpapi

import (
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/store"
)

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request, _ auth.Principal) {
	if err := s.store.Ping(r.Context()); err != nil {
		s.log.Error("health ping", slog.String("error", err.Error()))
		internalError(w)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status": "ok", "version": s.version, "rulesVersion": s.rulesVersion,
	})
}

func (s *Server) handlePair(w http.ResponseWriter, r *http.Request, _ auth.Principal) {
	var in struct {
		Code       string `json:"code"`
		DeviceName string `json:"deviceName"`
		Platform   string `json:"platform"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	res, err := s.auth.Pair(r.Context(), s.clientIP(r), in.Code, in.DeviceName, in.Platform)
	var blocked *auth.BlockedError
	switch {
	case errors.As(err, &blocked):
		writeError(w, http.StatusTooManyRequests, codeRateLimited,
			"Muitas tentativas com código errado. Aguarde e tente de novo.", blocked.RetryAfter)
	case errors.Is(err, auth.ErrBadDevice):
		validationFailed(w, "deviceName deve ter de 1 a 60 caracteres e platform deve ser ios, android ou web.")
	case errors.Is(err, auth.ErrInvalidCode):
		writeError(w, http.StatusBadRequest, codePairingInvalid, "Código de pareamento inválido, expirado ou já usado.", 0)
	case err != nil:
		s.log.Error("pair", slog.String("error", err.Error()))
		internalError(w)
	default:
		writeJSON(w, http.StatusCreated, map[string]string{
			"deviceToken": res.Token, "deviceId": res.DeviceID, "userId": res.UserID,
		})
	}
}

func (s *Server) handleCreatePairingCode(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	code, expires, err := s.auth.CreateCode(r.Context(), p.UserID)
	if err != nil {
		s.log.Error("create pairing code", slog.String("error", err.Error()))
		internalError(w)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"code": code, "expiresAt": isoTime(expires)})
}

type deviceDTO struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	Platform   string  `json:"platform"`
	CreatedAt  string  `json:"createdAt"`
	LastSeenAt *string `json:"lastSeenAt"`
	Current    bool    `json:"current"`
}

func (s *Server) handleListDevices(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	devs, err := s.store.ListDevices(r.Context(), p.UserID)
	if err != nil {
		s.log.Error("list devices", slog.String("error", err.Error()))
		internalError(w)
		return
	}
	out := make([]deviceDTO, 0, len(devs))
	for _, d := range devs {
		dto := deviceDTO{ID: d.ID, Name: d.Name, Platform: d.Platform, CreatedAt: isoTime(d.CreatedAt), Current: d.ID == p.DeviceID}
		if d.LastSeenAt != nil {
			v := isoTime(*d.LastSeenAt)
			dto.LastSeenAt = &v
		}
		out = append(out, dto)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleRevokeDevice(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	err := s.store.RevokeDevice(r.Context(), p.UserID, r.PathValue("id"), s.now())
	switch {
	case errors.Is(err, store.ErrNotFound):
		notFound(w)
	case err != nil:
		s.log.Error("revoke device", slog.String("error", err.Error()))
		internalError(w)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (s *Server) handleDeleteMe(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	existed, err := s.store.DeleteUser(r.Context(), p.UserID)
	switch {
	case err != nil:
		s.log.Error("delete user", slog.String("error", err.Error()))
		internalError(w)
	case !existed:
		notFound(w)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

type settingsDTO struct {
	Model             *string `json:"model"`
	Goal              *string `json:"goal"`
	DaysPerWeek       *int    `json:"daysPerWeek"`
	SessionMinutes    *int    `json:"sessionMinutes"`
	Limitations       *string `json:"limitations"`
	BirthYear         *int    `json:"birthYear"`
	TrainingStartDate *string `json:"trainingStartDate"`
}

// settingsInput is the PUT body: the GET body can be sent back as it came, so
// the read-only updatedAt is accepted and ignored.
type settingsInput struct {
	settingsDTO
	UpdatedAt *string `json:"updatedAt"`
}

type settingsResponse struct {
	settingsDTO
	UpdatedAt *string `json:"updatedAt"`
}

func toResponse(v store.Settings) settingsResponse {
	out := settingsResponse{settingsDTO: settingsDTO{
		Model: v.Model, Goal: v.Goal, DaysPerWeek: v.DaysPerWeek, SessionMinutes: v.SessionMinutes,
		Limitations: v.Limitations, BirthYear: v.BirthYear, TrainingStartDate: v.TrainingStartDate,
	}}
	if v.UpdatedAt != nil {
		t := isoTime(*v.UpdatedAt)
		out.UpdatedAt = &t
	}
	return out
}

func (s *Server) handleGetSettings(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	v, err := s.store.GetSettings(r.Context(), p.UserID)
	if err != nil {
		s.log.Error("get settings", slog.String("error", err.Error()))
		internalError(w)
		return
	}
	writeJSON(w, http.StatusOK, toResponse(v))
}

func (s *Server) handlePutSettings(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	var in settingsInput
	if !readJSON(w, r, &in) {
		return
	}
	now := s.now()
	v, msg := validateSettings(in.settingsDTO, now)
	if msg != "" {
		validationFailed(w, msg)
		return
	}
	if err := s.store.PutSettings(r.Context(), p.UserID, v, now); err != nil {
		s.log.Error("put settings", slog.String("error", err.Error()))
		internalError(w)
		return
	}
	saved, err := s.store.GetSettings(r.Context(), p.UserID)
	if err != nil {
		s.log.Error("get settings", slog.String("error", err.Error()))
		internalError(w)
		return
	}
	if v.Model != nil {
		s.resumePending(r, p.UserID) // analyses that were waiting for a model
	}
	writeJSON(w, http.StatusOK, toResponse(saved))
}

// validateSettings checks ranges (design §6) and turns blank strings into
// null. It returns a user-facing message for the first problem.
func validateSettings(in settingsDTO, now time.Time) (store.Settings, string) {
	v := store.Settings{
		Model: blankToNil(in.Model), Goal: blankToNil(in.Goal), Limitations: blankToNil(in.Limitations),
		DaysPerWeek: in.DaysPerWeek, SessionMinutes: in.SessionMinutes, BirthYear: in.BirthYear,
		TrainingStartDate: blankToNil(in.TrainingStartDate),
	}
	if v.Model != nil && (utf8.RuneCountInString(*v.Model) > 200 || strings.IndexFunc(*v.Model, unicode.IsControl) >= 0) {
		return v, "model deve ter até 200 caracteres, sem caracteres de controle."
	}
	if v.Goal != nil && *v.Goal != "hipertrofia" && *v.Goal != "forca" && *v.Goal != "manutencao" {
		return v, "goal deve ser hipertrofia, forca ou manutencao."
	}
	if v.DaysPerWeek != nil && (*v.DaysPerWeek < 1 || *v.DaysPerWeek > 7) {
		return v, "daysPerWeek deve estar entre 1 e 7."
	}
	if v.SessionMinutes != nil && (*v.SessionMinutes < 15 || *v.SessionMinutes > 240) {
		return v, "sessionMinutes deve estar entre 15 e 240."
	}
	if v.Limitations != nil && utf8.RuneCountInString(*v.Limitations) > 500 {
		return v, "limitations deve ter até 500 caracteres."
	}
	if v.BirthYear != nil && (*v.BirthYear < 1900 || *v.BirthYear > now.Year()) {
		return v, "birthYear deve estar entre 1900 e o ano atual."
	}
	if v.TrainingStartDate != nil {
		d, err := time.Parse("2006-01-02", *v.TrainingStartDate)
		if err != nil || d.After(now.Add(24*time.Hour)) {
			return v, "trainingStartDate deve ser uma data AAAA-MM-DD que não esteja no futuro."
		}
	}
	return v, ""
}

func blankToNil(s *string) *string {
	if s == nil {
		return nil
	}
	t := strings.TrimSpace(*s)
	if t == "" {
		return nil
	}
	return &t
}

func isoTime(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05Z") }
