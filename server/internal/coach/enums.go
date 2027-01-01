package coach

// Enums of src/types/exercise.ts (design §12). TestEnumsMatchApp compares
// these lists with the TypeScript file, so the two cannot drift apart.
var (
	MuscleGroups  = []string{"chest", "back", "traps", "shoulders", "biceps", "triceps", "legs", "femoral", "glutes", "calves", "adductor", "core", "cardio", "full_body"}
	Equipments    = []string{"barbell", "dumbbell", "machine", "cable", "bodyweight", "kettlebell", "band", "other"}
	ExerciseTypes = []string{"compound", "isolation"}
)
