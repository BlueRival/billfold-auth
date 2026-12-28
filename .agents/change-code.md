# Add a feature or change the package

1. Take or open the issue, then make a branch from `main` named `<issue number>-<short name>`.
2. Read `decisions.md` for what is decided. The design is `.agents/auth.md` in https://github.com/BlueRival/billfold.
3. Write the test first, in `test`, and see it fail.
4. Change the code in `src`. The rules in AGENTS.md hold.
5. A rule of `Store` or `Handler` has a check in its suite (`src/testkit`), and a test that breaks the rule and is found.
6. Update README.md when what a user can do changes, and `decisions.md` when something is decided or settled.
7. Run the commands in AGENTS.md. Coverage stays at 90 percent or more; commit the updated `.github/metrics.json`.
8. Open a draft pull request. The scope is `revision`. It is `major` only for
   a change that breaks code, which the owner decides: before 1.0.0 that scope raises the second number, not the first.

A change to an interface is a change for every transport and storage. It is decided in
https://github.com/BlueRival/billfold first.
