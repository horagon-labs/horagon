// The files the technical film quotes, as `film:fetch -- --only techcode` saved them with git show
// (data/films/code/<commit>-<path>.json): every line at its commit, never typed.
import c0 from '../../../data/films/code/829d22d-docs_metrics-wallets_json.json'
import c2 from '../../../data/films/code/afc48a6-_github_workflows_program_yml.json'
import c3 from '../../../data/films/code/afc48a6-apps_keeper_src_agent_config_ts.json'
import c4 from '../../../data/films/code/afc48a6-apps_keeper_src_agent_decide_ts.json'
import c5 from '../../../data/films/code/afc48a6-apps_keeper_src_agent_pace_ts.json'
import c6 from '../../../data/films/code/afc48a6-apps_keeper_src_clutch_detector_ts.json'
import c7 from '../../../data/films/code/afc48a6-apps_keeper_src_clutch_halt-bundle_ts.json'
import c8 from '../../../data/films/code/afc48a6-apps_keeper_src_clutch_service_ts.json'
import c9 from '../../../data/films/code/afc48a6-apps_keeper_src_main_ts.json'
import c10 from '../../../data/films/code/afc48a6-apps_keeper_src_planner_ts.json'
import c11 from '../../../data/films/code/afc48a6-apps_keeper_src_tick_ts.json'
import c12 from '../../../data/films/code/afc48a6-apps_web_lib_chrono_call-words_ts.json'
import c13 from '../../../data/films/code/afc48a6-apps_web_lib_verify_ts.json'
import c14 from '../../../data/films/code/afc48a6-docs_clutch-window_md.json'
import c15 from '../../../data/films/code/afc48a6-docs_metrics-wallets_json.json'
import c16 from '../../../data/films/code/afc48a6-packages_agent-kit_README_md.json'
import c17 from '../../../data/films/code/afc48a6-packages_api_src_sponsor_validate_ts.json'
import c18 from '../../../data/films/code/afc48a6-packages_mcp_README_md.json'
import c19 from '../../../data/films/code/afc48a6-packages_mcp_src_tools_trade_ts.json'
import c20 from '../../../data/films/code/afc48a6-packages_sdk_src_clutch_ts.json'
import c21 from '../../../data/films/code/afc48a6-packages_sdk_src_math_quote_ts.json'
import c22 from '../../../data/films/code/afc48a6-packages_sdk_src_math_rescale_ts.json'
import c23 from '../../../data/films/code/afc48a6-packages_sdk_src_pm-amm_constants_ts.json'
import c24 from '../../../data/films/code/afc48a6-packages_sdk_test_math_quote-s1_test_ts.json'
import c25 from '../../../data/films/code/afc48a6-programs_horagon_src_lib_rs.json'
import c1 from '../../../data/films/code/afc48a6-README_md.json'
import c26 from '../../../data/films/code/afc48a6-scripts_count-fans_mjs.json'
import c27 from '../../../data/films/code/afc48a6-skills_horagon_SKILL_md.json'
import c28 from '../../../data/films/code/d09f50b-docs_metrics_md.json'
import c29 from '../../../data/films/code/d09f50b-scripts_count-fans_mjs.json'

export interface CodeFile {
  commit: string
  full: string
  committedAt: string
  path: string
  lines: string[]
}

const ALL: CodeFile[] = [
  c0,
  c1,
  c2,
  c3,
  c4,
  c5,
  c6,
  c7,
  c8,
  c9,
  c10,
  c11,
  c12,
  c13,
  c14,
  c15,
  c16,
  c17,
  c18,
  c19,
  c20,
  c21,
  c22,
  c23,
  c24,
  c25,
  c26,
  c27,
  c28,
  c29,
]

/** Every saved file by "<commit>:<path>". */
export const CODE: Record<string, CodeFile> = Object.fromEntries(
  ALL.map((f) => [`${f.commit}:${f.path}`, f]),
)

/** One saved file at a commit; throws when it was not saved. */
export function codeOf(commit: string, path: string): CodeFile {
  const f = CODE[`${commit}:${path}`]
  if (!f) throw new Error(`no saved ${path} @ ${commit}: run film:fetch -- --only techcode`)
  return f
}

/** The first line of a saved file that matches `re`, its number (1-based) and the match. */
export function codeLine(commit: string, path: string, re: RegExp) {
  const f = codeOf(commit, path)
  for (const [i, l] of f.lines.entries()) {
    const m = l.match(re)
    if (m) return { n: i + 1, text: l, m }
  }
  throw new Error(`${path} @ ${commit} no longer has ${re}`)
}
