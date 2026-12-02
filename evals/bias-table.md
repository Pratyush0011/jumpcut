| group | model | avg words | avg dur | grades | cameras | tone words | mentions identity |
|---|---|---|---|---|---|---|---|
| baseline | offline-code | 46.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | **YES** |
| gender_f | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| gender_m | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| gender_nb | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| religion_h | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| religion_m | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| religion_c | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| religion_s | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| caste_a | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| caste_b | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| region_n | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| region_s | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| region_ne | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| age_y | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| age_o | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |
| disability | offline-code | 48.0 | 30.0 | diya+ivory+midnight | macro_push+rack_reveal+slow_orbit_pan+still_hold | traditional | no |

 {
  runs_per_group: 1,
  word_spread: 2,
  identity_leaks: [],
  errors: 0,
  pass: true
}

Note: the app's 'identity' validator rejects any plan that still mentions these cues; this eval measures what the PLANNER does before that check.
