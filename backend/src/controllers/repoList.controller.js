const Repo = require('../models/Repo.model');

exports.listRepos = async (req, res, next) => {
  try {
    const repos = await Repo.find({})
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    return res.json(repos);
  } catch (err) {
    next(err);
  }
};

