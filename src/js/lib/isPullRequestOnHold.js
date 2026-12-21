function isPullRequestOnHold(title) {
    return /\[(?:hold|wip)/i.test(title);
}

export default isPullRequestOnHold;
