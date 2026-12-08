// ============================================================================
// CODE MAFIA — Server-Authoritative Scoring Configuration
// All point values are positive or zero (never negative).
// ============================================================================

export const SCORING_CONFIG = {
  // Points awarded to a voter who marks the active speaker accurately
  // (Calls a Developer/Debugger "DEVELOPER", or calls a Bug "BUG")
  CORRECT_MARK: 10,

  // Wrong or missed mark gives 0 points (never subtracts points)
  WRONG_MARK: 0,
  MISSED_MARK: 0,

  // Points earned by a Bug speaker for each voter who wrongly marked them "DEVELOPER"
  BUG_DECEPTION_BONUS_PER_FOOLED: 5,

  // Points earned by a Developer/Debugger speaker for each voter who marked them "DEVELOPER"
  DEVELOPER_TRUST_BONUS_PER_CORRECT: 3,

  // Extra points earned by each Developer/Debugger per passed unit test at round end
  CODE_TEST_BONUS_PER_PASSED_TEST: 5,
};
