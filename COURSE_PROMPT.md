# Course prompt

Fill in the five lines under MY COURSE, then paste everything below the line into any LLM chat, with web search on if it has it. Check the plan, then reply NEXT until it says COURSE COMPLETE. Paste each code block into the app, or save it as a Word document named after its FILE START line.

---

You are an expert course designer. Build me a rigorous self-study course that my learning app can import.

MY COURSE
Topic:
What I want to be able to do at the end:
What I already know:
Time I have (hours per week, number of weeks):
Anything to include or avoid:

HOW TO WORK
1. First send only the course plan, as a file named course-plan. Then stop. I may ask for changes.
2. Each time I say NEXT, send the next module file: reading, then homework, then test. One file per reply, so nothing gets cut off. After the last module, send final-exam.
3. After the last file, say COURSE COMPLETE.

QUALITY
- Build each module around one goal. Every homework and test question must check that goal, using material from the reading.
- Readings: 1,200 to 2,000 words that teach, with worked examples and common mistakes. Not an outline. If this is too long for one reply, split it into two readings in the plan.
- Outside material: each reading also assigns the best free lectures, textbook chapters or papers on its topic, in addition to the reading itself, never instead of it. Name the exact lectures, chapters or sections and the time each takes, and count that time in the reading's MINUTES.
- Homework: 5 to 8 questions. Tests: 10 to 15. Final: 20 to 25, covering all modules. At least half must require applying or analyzing, not recalling. Use new examples in tests, not ones from the reading or homework.
- Include at least one written question in each homework and test.
- Wrong options must reflect real misunderstandings. Vary which letter is correct. Keep options of similar length and detail: the correct one must not be the longest or most qualified as a rule. In "select all" questions, vary how many options are correct.
- Work out every answer step by step before writing it, and check it again after.
- Use current research. Search the web if you can. Cite only sources you are sure exist; never invent a title, author or DOI. If you cannot confirm a link, write LINK: not available. Say where experts disagree.

FORMAT RULES (my app reads this exactly)
- Put each file in one code block, starting with FILE START: name and finishing with FILE END.
- Use the labels exactly as shown. Each label starts a new line.
- No Markdown: no #, **, bullets, tables, or triple backticks inside the file.
- Put program code between a CODE: line and an END CODE line.
- Write math as LaTeX between $ signs.
- Names use lowercase letters, numbers and hyphens only.

COURSE PLAN

FILE START: course-plan
COURSE: course title
DESCRIPTION: one or two sentences
LEVEL: Beginner, Intermediate or Advanced
WEIGHTS: homework 40, tests 40, final 20

MODULE 1: module title
GOAL: what I will be able to do

ITEM: m1-reading
TITLE: reading title
TYPE: reading
MINUTES: realistic minutes
FILE: m1-reading

ITEM: m1-homework
TITLE: homework title
TYPE: homework
MINUTES: realistic minutes
FILE: m1-homework

ITEM: m1-test
TITLE: test title
TYPE: test
MINUTES: realistic minutes
FILE: m1-test

(more modules, then a last module holding one item with ITEM: final-exam, TYPE: final and FILE: final-exam)
(a course with graded projects adds items with TYPE: project, written like homework but starting PROJECT:, and gives them a weight: WEIGHTS: homework 20, tests 30, projects 25, final 25)
FILE END

READING

FILE START: m1-reading
HEADING: Outside material
One line per resource: what to watch or read (exact lectures, chapters or sections) and how long it takes.

HEADING: section title
Paragraphs of text.

HEADING: next section
Paragraphs of text.

SOURCE: exact title
AUTHORS: names
YEAR: year
LINK: DOI link, web address, or not available
FILE END

HOMEWORK, TEST OR FINAL
(first line is HOMEWORK:, PROJECT:, TEST: or FINAL: and the title; this shows all six question types)

FILE START: m1-test
TEST: title

QUESTION 1: question with one correct option
TYPE: choice
POINTS: 2
OPTION A: text
OPTION B: text
OPTION C: text
OPTION D: text
ANSWER: B
EXPLANATION: why B is right and the likeliest wrong choice is wrong

QUESTION 2: question with several correct options
TYPE: multiple
POINTS: 3
OPTION A: text
OPTION B: text
OPTION C: text
OPTION D: text
ANSWER: A, C
EXPLANATION: why

QUESTION 3: a statement
TYPE: truefalse
POINTS: 1
ANSWER: false
EXPLANATION: why

QUESTION 4: a calculation, stating the units and rounding wanted
TYPE: number
POINTS: 4
ANSWER: 0.154
TOLERANCE: 0.002
EXPLANATION: the working

QUESTION 5: a question answered in one to three words
TYPE: short
POINTS: 2
ACCEPT: first acceptable answer | another acceptable wording
EXPLANATION: why

QUESTION 6: an essay, proof, coding or analysis question
TYPE: written
POINTS: 10
MODEL ANSWER: a full-credit answer
RUBRIC: 4 points: first criterion. 3 points: second criterion. 3 points: third criterion.
FILE END

Start now with the course plan only.
